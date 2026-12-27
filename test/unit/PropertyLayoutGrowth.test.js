import { spawn } from 'node:child_process';
import path from 'node:path';
import { beforeAll, describe, expect, it } from '@jest/globals';
import { CASES, FACTOR, PIECES } from './PropertyLayoutGrowthSupport.js';

/**
 * `PropertyLayout.ts` promises that its work grows with the size of its input, never with the square of it (one pass
 * for the JSON of a value, a loop for the spaces at the end of a line). A time limit on one big case does not keep
 * that promise: the limits of PropertyLayout.test.js and PropertyLayoutLimits.test.js are 20 to 200 times what the code
 * needs, so a planted quadratic (`spaceJson` rebuilding its text at every comma took 7.7 seconds for a nesting of
 * 100,000 objects) passed all of them. This asks the question that a quadratic cannot pass: is the same volume of input
 * as much work in one piece as in many small ones?
 *
 * For each case the same volume `V` is rendered once as one input of size `V`, and as `PIECES` inputs of size
 * `V / PIECES`. A linear layout needs about the same work for both (the one piece costs about as much as the sum of the
 * small ones); a quadratic one needs `PIECES` times more for the one piece. The work is the CPU time, which a busy
 * machine does not stretch the way it stretches the wall clock, the least of three runs, after runs that warm the code
 * up.
 *
 * The measurement runs in a process of its own (`PropertyLayoutGrowthWorker.js`) with the flags below. In a Jest worker
 * the one big piece also paid for what the garbage collector does with data that does not fit its young generation, and
 * for the collector's own threads: a linear layout read 2 to 3 there on a quiet machine and 4.06 on a loaded runner. In
 * the process of its own it reads about 1.
 */

const WORKER = path.resolve('test/unit/PropertyLayoutGrowthWorker.js');
/**
 * `--expose-gc` lets the worker collect the garbage before a run. A young generation as large as the work and a collector
 * that does not use threads of its own keep the CPU time of one big piece and of many small ones comparable.
 */
const NODE_FLAGS = [
  '--expose-gc',
  '--max-semi-space-size=128',
  '--min-semi-space-size=128',
  '--single-threaded-gc',
];
const TIMEOUT_MS = 100000;

/** Runs the worker once and answers its rows by their names. */
function measureInProcessOfItsOwn() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...NODE_FLAGS, WORKER], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NODE_OPTIONS: '' },
      timeout: TIMEOUT_MS,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code !== 0) {
        reject(
          new Error(
            `the measuring process ended with ${code ?? signal}: ${stderr.slice(0, 2000)}`
          )
        );
        return;
      }
      const rows = stdout
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      resolve(new Map(rows.map((row) => [row.name, row])));
    });
  });
}

describe('the work of the layout grows with the size of its input, not with its square', () => {
  let rows;
  beforeAll(async () => {
    rows = await measureInProcessOfItsOwn();
  }, TIMEOUT_MS + 10000);

  for (const { name } of CASES) {
    it(`does about the same work for ${name} in one piece as in ${PIECES} small ones`, () => {
      const { oneBig, manySmall, ratio } = rows.get(name);
      // the sizes say what failed: a quadratic is about PIECES times the work in one piece
      const said = `one piece ${oneBig.toFixed(1)} ms, ${PIECES} pieces ${manySmall.toFixed(1)} ms, ratio ${ratio.toFixed(2)}`;
      expect([said, ratio < FACTOR]).toEqual([said, true]);
    });
  }

  it('tells work that is quadratic from work that is linear, so that the check can fail', () => {
    // a quadratic loop does PIECES times more work in one piece, a linear one the same
    const { quadratic, linear } = rows.get('control');
    expect(quadratic).toBeGreaterThan(FACTOR * 2);
    expect(linear).toBeLessThan(FACTOR);
  });
});
