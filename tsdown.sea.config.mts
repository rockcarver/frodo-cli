import { defineConfig } from 'tsdown';

// The one build switch for record and replay of HTTP traffic (FRODO_MOCK, core
// record 0038): FRODO_RELEASE_BUILD=1, which the jobs of pipeline.yml that build
// a release binary set, leaves it out. Every other build, a clone's and the
// binary that the tests run included, holds it.
const release = process.env.FRODO_RELEASE_BUILD === '1';
// keep in step with tsdown.config.ts (test/unit/ReleaseWithoutReplay.test.js)
const recordReplayPackages = [
  '@pollyjs/adapter-node-http',
  '@pollyjs/core',
  '@pollyjs/persister-fs',
];

// Phase 7: single self-contained CJS bundle for native SEA.
// node --build-sea requires one entry and no sibling chunks, so code
// splitting is off and there is exactly one output file.
export default defineConfig({
  entry: ['src/app.ts'],
  outDir: 'dist-sea',
  outExtensions: () => ({ js: '.cjs' }),
  format: 'cjs',
  dts: false,
  sourcemap: false,
  clean: true,
  shims: true,
  platform: 'node',
  outputOptions: { codeSplitting: false },
  // Self-contained by design (single SEA bundle); onlyBundle:false silences
  // tsdown's detected-dependencies hint and its long dep list.
  // NOTE on placement: every bundled runtime package (including the
  // inquirer prompts) lives in devDependencies -- tsdown inlines those
  // automatically, while anything listed under `dependencies` is
  // auto-externalized unless forced via deps.alwaysBundle, which would
  // break this binary outright (no node_modules to resolve against).
  deps: {
    onlyBundle: false,
    neverBundle: release ? recordReplayPackages : [],
  },
  define: {
    __CLI_BUILD_TIMESTAMP__: JSON.stringify(new Date().toISOString()),
  },
});
