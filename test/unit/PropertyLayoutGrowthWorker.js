/**
 * The process in which PropertyLayoutGrowth.test.js measures: it renders every case of the guard and writes one line of
 * JSON for each, and one for the control. Started with `--expose-gc` (see the flags of the test).
 */
import { registerHooks } from 'node:module';
import { CASES, control, growth } from './PropertyLayoutGrowthSupport.js';

// the sources name their modules without an extension, which Node does not resolve by itself
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (!specifier.startsWith('.')) throw error;
      return next(`${specifier}.ts`, context);
    }
  },
});

if (typeof globalThis.gc !== 'function') {
  throw new Error('the growth guard measures with --expose-gc');
}
const layout = await import('../../src/utils/terminal/PropertyLayout.ts');
const say = (row) => process.stdout.write(`${JSON.stringify(row)}\n`);

for (const { name, volume, render } of CASES) {
  say({ name, ...growth((n) => render(layout, n), volume) });
}
say({ name: 'control', ...control() });
