/**
 * What the growth guard of the layout (PropertyLayoutGrowth.test.js) renders and how it measures it: the CPU time of a
 * process for the same volume as one input and as many small ones. The measurement runs in a process of its own
 * (`PropertyLayoutGrowthWorker.js`), so this module imports nothing of the layout: each case is given it.
 */

export const PIECES = 32;
/**
 * The limit of the ratio: a linear layout measures about 1 here, a quadratic one up to about `PIECES` (less when its
 * quadratic part is small, which is why the two cases that wrap and that build rows are big).
 */
export const FACTOR = 4;
/** A case that has already taken this long stops being repeated: a layout that slow has failed already. */
const ENOUGH_MS = 1500;

/** The cases: what each one renders for a volume `n`, and a volume at which the work is tens of milliseconds. */
export const CASES = [
  {
    name: 'the JSON of a list of numbers beyond the depth limit (a space after each comma)',
    volume: 40000,
    render: ({ renderProperties }, n) =>
      renderProperties(
        { k: { list: Array.from({ length: n }, (_, i) => i) } },
        { maxDepth: 0 }
      ),
  },
  {
    name: 'the JSON of strings that hold commas, colons, quotes and backslashes',
    volume: 25000,
    render: ({ renderProperties }, n) =>
      renderProperties(
        { k: { list: new Array(n).fill('a,b: "c" \\ d') } },
        { maxDepth: 0 }
      ),
  },
  {
    name: 'the JSON of an object of many keys',
    volume: 20000,
    render: ({ renderProperties }, n) => {
      const object = {};
      for (let i = 0; i < n; i += 1) object[`k${i}`] = i;
      return renderProperties({ k: { object } }, { maxDepth: 0 });
    },
  },
  {
    name: 'a long run of spaces between two words, with a width and without',
    volume: 50000,
    render: ({ renderProperties }, n) => {
      const value = `x${' '.repeat(n)}y`;
      renderProperties({ a: value });
      return renderProperties({ a: value }, { width: 80 });
    },
  },
  {
    name: 'spaces at the end of a very long line',
    volume: 50000,
    render: ({ renderProperties }, n) =>
      renderProperties({ a: `${'word '.repeat(n / 5)}${' '.repeat(n)}` }),
  },
  {
    name: 'a value of many words that wraps at a width',
    volume: 800000,
    render: ({ renderProperties }, n) =>
      renderProperties({ a: 'word '.repeat(n) }, { width: 80 }),
  },
  {
    name: 'a block of many rows',
    volume: 120000,
    render: ({ renderProperties }, n) => {
      const rows = {};
      for (let i = 0; i < n; i += 1) rows[`key${i}`] = `value ${i}`;
      return renderProperties(rows, { width: 80 });
    },
  },
  {
    name: 'a text of many lines and a list of many items',
    volume: 30000,
    render: ({ renderDocument }, n) =>
      renderDocument(
        [
          { section: 'T', text: 'a line of text\n'.repeat(n) },
          { section: 'L', items: new Array(n).fill('an item') },
        ],
        { width: 60 }
      ),
  },
];

/**
 * The CPU time, in milliseconds, of this process while `run` runs. What earlier runs left is collected first, when the
 * process was started with `--expose-gc`, so that a run does not pay for it. Not `process.threadCpuUsage()`: Linux reads
 * the time of one thread only to the last tick of its clock, so a run of a millisecond can come out as zero.
 */
const cpuMs = (run) => {
  globalThis.gc?.();
  const before = process.cpuUsage();
  run();
  const after = process.cpuUsage(before);
  return (after.user + after.system) / 1000;
};

/** The least CPU time of up to three runs of `run` (one run when it takes long). */
const leastCpuMs = (run) => {
  let least = Infinity;
  let spent = 0;
  for (let i = 0; i < 3 && spent < ENOUGH_MS; i += 1) {
    const took = cpuMs(run);
    spent += took;
    least = Math.min(least, took);
  }
  return least;
};

/** What the work of one piece of size `volume` costs, as the ratio of one piece to the sum of `PIECES` smaller ones. */
const measure = (render, volume) => {
  // the code runs at the small size before it is measured: compiling it is no work of the input
  render(Math.floor(volume / PIECES));
  render(Math.floor(volume / PIECES));
  const oneBig = leastCpuMs(() => render(volume));
  const manySmall = leastCpuMs(() => {
    for (let i = 0; i < PIECES; i += 1) render(Math.floor(volume / PIECES));
  });
  return { oneBig, manySmall, ratio: oneBig / manySmall };
};

/**
 * The ratio of `measure`, measured once more when it is over the limit and the lesser of the two taken: what falls into
 * the big side by chance does not come twice, and work that is quadratic reads over the limit both times.
 * `confirm: false` is for what is known to be over it (the control).
 */
export const growth = (render, volume, { confirm = true } = {}) => {
  const first = measure(render, volume);
  if (!confirm || first.ratio < FACTOR) return first;
  const second = measure(render, volume);
  return second.ratio < first.ratio ? second : first;
};

/** A loop of `steps` steps, to be the work of the controls. */
const loop = (steps) => {
  let sum = 0;
  for (let i = 0; i < steps; i += 1) sum = (sum + i * 7) | 0;
  return sum;
};

/**
 * The control of the guard: work that is quadratic in its input, and work that is linear, measured the way the cases
 * are. The quadratic one must read about `PIECES`, the linear one about 1. The sizes are big enough that the big side
 * is 100 ms and not 2 ms: a few milliseconds of an engine that has not warmed up is the difference between a ratio of
 * 3 and one of 30 (the first version of this control failed once in 14 runs for that reason).
 */
export const control = () => ({
  quadratic: growth((n) => loop(n * n), 12800, { confirm: false }).ratio,
  linear: growth((n) => loop(n * 4000), 12800).ratio,
});
