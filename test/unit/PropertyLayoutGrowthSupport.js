/**
 * What the growth guard of the layout (PropertyLayoutGrowth.test.js) measures with: the CPU time of this process for the
 * same volume as one input and as many small ones. It is a module of its own so that the control of the guard can also
 * be run in a fresh process (`node -e "import('./test/unit/PropertyLayoutGrowthSupport.js').then(m => console.log(m.control()))"`),
 * where nothing has warmed the engine up.
 */

export const PIECES = 32;
/** The limit of the ratio: a linear layout measures 0.1 to 2.4 here, a quadratic one up to about 32. */
export const FACTOR = 4;
/** A case that has already taken this long stops being repeated: a layout that slow has failed already. */
const ENOUGH_MS = 1500;

/** The CPU time, in milliseconds, of this process while `run` runs. */
const cpuMs = (run) => {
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
 * The ratio of `measure`, measured once more when it is over the limit and the lesser of the two taken: a collection of
 * garbage that falls into the big side does not come twice, and work that is quadratic reads over the limit both times.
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
