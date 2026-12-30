import { defineConfig } from 'tsdown';

const devDeps = [
  '@types/fs-extra',
  '@types/jest',
  '@types/node',
  '@typescript-eslint/eslint-plugin',
  '@typescript-eslint/parser',
  '@yao-pkg/pkg',
  'del',
  'eslint',
  'eslint-config-prettier',
  'eslint-plugin-import',
  'eslint-plugin-jest',
  'eslint-plugin-jsx-a11y',
  'eslint-plugin-prettier',
  'eslint-plugin-simple-import-sort',
  'jest',
  'map-stream',
  'prettier',
  'rimraf',
  'ts-jest',
  'tsup',
  'typescript',
];

// Record and replay of HTTP traffic (FRODO_MOCK) is not part of the npm package
// (core record 0038): these are loaded from node_modules, and only by a process
// that sets FRODO_MOCK, so a clone has them and an installed package does not.
// Keep in step with tsdown.sea.config.mts (test/unit/ReleaseWithoutReplay.test.js).
const recordReplayPackages = [
  '@pollyjs/adapter-node-http',
  '@pollyjs/core',
  '@pollyjs/persister-fs',
];

export default defineConfig({
  entry: [
    'src/app.ts',
    'src/launch.ts',
    'src/cli/shell/engine-worker.ts',
  ],
  format: 'cjs',
  dts: true,
  sourcemap: true,
  // The maps keep the line and column mapping and embed no source text: the text was about half of the download, and
  // a stack trace names the file, line and column without it.
  outputOptions: { sourcemapExcludeSources: true },
  clean: true,
  shims: true,
  platform: 'node',
  define: {
    __CLI_BUILD_TIMESTAMP__: JSON.stringify(new Date().toISOString()),
  },
  // Bundling all production deps into dist/ is the design (zero-dep
  // published package); onlyBundle:false is tsdown's "we know" switch that
  // silences the detected-dependencies hint and its long dep list.
  // NOTE on placement: every bundled runtime package (including the
  // inquirer prompts) lives in devDependencies -- tsdown inlines those
  // automatically, while anything listed under `dependencies` is
  // auto-externalized unless forced via deps.alwaysBundle, which would
  // break the SEA binary (no node_modules to resolve against) and reopen
  // the npm audit surface the zero-dep design deliberately keeps empty.
  deps: {
    neverBundle: [...devDeps, ...recordReplayPackages],
    onlyBundle: false,
  },
});
