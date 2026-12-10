#!/usr/bin/env node
// One line for the step summary of a `Test` shard in .github/workflows/pipeline.yml:
// how long Jest took, how much suite time it ran, and what tools/TimingSequencer.cjs
// expected for this shard, so that a maintainer can see how well the four shards
// are balanced without opening the logs. docs/PIPELINE.md, "Test".
//
//   node tools/jest-shard-summary.mjs <jest --json file> [<TIMING_SEQUENCER_REPORT file>]
//
// It only reports. It never fails: a missing or unreadable file (the job failed
// before Jest ran) prints one line that says so and exits 0, so that it cannot
// change the result of the job.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const n = (value) => Math.round(value).toLocaleString('en-US');

/**
 * The line for one shard. `results` is the parsed `jest --json` file (it has
 * no perfStats: the time of a suite is its endTime minus its startTime), and
 * `plan` the parsed report of the sequencer, or undefined.
 */
export function summarize(results, plan) {
  const suites = results.testResults ?? [];
  const wall =
    suites.length === 0
      ? 0
      : (Math.max(...suites.map((s) => s.endTime)) - results.startTime) / 1000;
  const suiteTime =
    suites.reduce((sum, s) => sum + (s.endTime - s.startTime), 0) / 1000;
  const which = plan
    ? `Shard ${plan.shardIndex} of ${plan.shardCount}`
    : 'Shard';
  const parts = [
    `${n(results.numTotalTestSuites)} suites, ${n(results.numTotalTests)} tests, ${n(results.numFailedTests)} failed`,
    `jest ${(wall / 60).toFixed(1)} min (${n(wall)} s)`,
    `suite time ${n(suiteTime)} s`,
  ];
  if (plan) {
    parts.push(
      `sequencer expected ${n(plan.expectedSeconds)} s, ${((100 * plan.expectedSeconds) / plan.expectedSecondsOfAllShards).toFixed(1)} % of ${n(plan.expectedSecondsOfAllShards)} s (${n(plan.estimatedFromSize)} suites estimated from file size)`
    );
  }
  return `- ${which}: ${parts.join('; ')}`;
}

/** The same for two files; a missing or broken file gives a line that says so. */
export function summarizeFiles(resultsFile, planFile) {
  try {
    if (!existsSync(resultsFile)) {
      return `- No Jest result file (${resultsFile}): the job stopped before Jest wrote it.`;
    }
    const results = JSON.parse(readFileSync(resultsFile, 'utf8'));
    const plan =
      planFile && existsSync(planFile)
        ? JSON.parse(readFileSync(planFile, 'utf8'))
        : undefined;
    return summarize(results, plan);
  } catch (error) {
    return `- The Jest result of this shard could not be summarized: ${error.message}`;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [resultsFile, planFile] = process.argv.slice(2);
  console.log(summarizeFiles(resultsFile, planFile));
}
