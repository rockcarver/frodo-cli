import { describe, expect, it } from '@jest/globals';
import {
  renderDocument,
  renderProperties,
} from '../../src/utils/terminal/PropertyLayout';
import {
  control,
  FACTOR,
  growth,
  PIECES,
} from './PropertyLayoutGrowthSupport.js';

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
 * small ones); a quadratic one needs `PIECES` times more for the one piece. The work is the CPU time of this process,
 * which a busy machine does not stretch the way it stretches the wall clock, the least of three runs, after runs that
 * warm the code up. The limit is 4 times: a linear layout measures between 0.1 and 2.4, a quadratic one up to about 32
 * (less when its quadratic part is small, which is why the two cases that wrap and that build rows are big: a
 * quadratic that copies the lines of a wrap, or the rows, at each step reads 4.7 and 5.4 at the size of the other
 * cases, and 12 and more at the size of these).
 */

/** The cases: what each one renders for a volume `n`, and a volume at which the work is tens of milliseconds. */
const CASES = [
  {
    name: 'the JSON of a list of numbers beyond the depth limit (a space after each comma)',
    volume: 40000,
    render: (n) =>
      renderProperties(
        { k: { list: Array.from({ length: n }, (_, i) => i) } },
        { maxDepth: 0 }
      ),
  },
  {
    name: 'the JSON of strings that hold commas, colons, quotes and backslashes',
    volume: 25000,
    render: (n) =>
      renderProperties(
        { k: { list: new Array(n).fill('a,b: "c" \\ d') } },
        { maxDepth: 0 }
      ),
  },
  {
    name: 'the JSON of an object of many keys',
    volume: 20000,
    render: (n) => {
      const object = {};
      for (let i = 0; i < n; i += 1) object[`k${i}`] = i;
      return renderProperties({ k: { object } }, { maxDepth: 0 });
    },
  },
  {
    name: 'a long run of spaces between two words, with a width and without',
    volume: 50000,
    render: (n) => {
      const value = `x${' '.repeat(n)}y`;
      renderProperties({ a: value });
      return renderProperties({ a: value }, { width: 80 });
    },
  },
  {
    name: 'spaces at the end of a very long line',
    volume: 50000,
    render: (n) =>
      renderProperties({ a: `${'word '.repeat(n / 5)}${' '.repeat(n)}` }),
  },
  {
    name: 'a value of many words that wraps at a width',
    volume: 800000,
    render: (n) => renderProperties({ a: 'word '.repeat(n) }, { width: 80 }),
  },
  {
    name: 'a block of many rows',
    volume: 120000,
    render: (n) => {
      const rows = {};
      for (let i = 0; i < n; i += 1) rows[`key${i}`] = `value ${i}`;
      return renderProperties(rows, { width: 80 });
    },
  },
  {
    name: 'a text of many lines and a list of many items',
    volume: 30000,
    render: (n) =>
      renderDocument(
        [
          { section: 'T', text: 'a line of text\n'.repeat(n) },
          { section: 'L', items: new Array(n).fill('an item') },
        ],
        { width: 60 }
      ),
  },
];

describe('the work of the layout grows with the size of its input, not with its square', () => {
  for (const { name, volume, render } of CASES) {
    it(`does about the same work for ${name} in one piece as in ${PIECES} small ones`, () => {
      const { oneBig, manySmall, ratio } = growth(render, volume);
      // the sizes say what failed: a quadratic is about PIECES times the work in one piece
      const said = `one piece ${oneBig.toFixed(1)} ms, ${PIECES} pieces ${manySmall.toFixed(1)} ms, ratio ${ratio.toFixed(2)}`;
      expect([said, ratio < FACTOR]).toEqual([said, true]);
    });
  }

  it('tells work that is quadratic from work that is linear, so that the check can fail', () => {
    // a quadratic loop does PIECES times more work in one piece, a linear one the same
    const { quadratic, linear } = control();
    expect(quadratic).toBeGreaterThan(FACTOR * 2);
    expect(linear).toBeLessThan(FACTOR);
  });
});
