---
paths:
  - "/package.json"
  - "/tsdown.config.ts"
  - "/tsdown.sea.config.mts"
---
<!-- Generated: do not edit. Source: .github/instructions/dependencies.instructions.md. Regenerate with: node tools/generate-claude-rules.mjs -->

# Dependencies

This CLI ships as a zero-dependency package: `dependencies` in `package.json` stays empty.

- **A package imported by shipped code goes in `devDependencies`.** The bundler (tsdown) inlines `devDependencies` into the bundle and externalizes anything under `dependencies`. An externalized package breaks the native binary at runtime, because no `node_modules` exists next to it.
- **The one exception is record and replay** ([core 0038](../../docs/decisions/core/0038-published-packages-have-no-runtime-dependencies-and-do-not-contain-record-and-replay.md)): the `@pollyjs/*` packages are `devDependencies` listed in `recordReplayPackages` of both tsdown configs, so that the npm package and the release binaries (`FRODO_RELEASE_BUILD=1`) do not hold them. `tools/check-release-build.mjs` checks a build ([docs/BUILD-ENV.md, section 2.2.1](../../docs/BUILD-ENV.md)). Leaving another package out is a new decision.
- **If something genuinely cannot be bundled,** raise it as a design problem in the pull request instead of moving it to `dependencies` or forcing `alwaysBundle`.
- **After changing the dependency graph,** run the verification in [docs/BUILD-ENV.md, section 2.2.1](../../docs/BUILD-ENV.md): build fresh and confirm the bundles contain no bare `require("@...")`.
