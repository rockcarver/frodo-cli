#!/usr/bin/env node
/**
 * Fails a final release that has no highlights in
 * src/help/ReleaseHighlights.json: frodo shows them to users after an update.
 * A prerelease passes.
 *
 *   node tools/check-release-highlights.mjs 5.0.0
 */
import { readFileSync } from 'node:fs';

const version = (process.argv[2] ?? '').replace(/^v/, '');
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version)) {
  console.error(`::error::Not a version: '${version}'`);
  process.exit(1);
}

if (!version.includes('-')) {
  const highlights = JSON.parse(
    readFileSync(
      new URL('../src/help/ReleaseHighlights.json', import.meta.url),
      'utf8'
    )
  )[version];
  if (!Array.isArray(highlights) || highlights.length === 0) {
    console.error(
      `::error::Release ${version} has no highlights. Add them to src/help/ReleaseHighlights.json, breaking changes first.`
    );
    process.exit(1);
  }
}
