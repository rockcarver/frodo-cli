#!/usr/bin/env node
/**
 * Notices a final release that has no highlights in
 * src/help/ReleaseHighlights.json: frodo shows them to users after an
 * update, when a maintainer chose to write them for a release worth calling
 * out. They are optional, so their absence is never a reason to fail a
 * build or a release; this only prints a notice. A prerelease is silent.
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
    console.log(
      `::notice::Release ${version} has no highlights in src/help/ReleaseHighlights.json. That is fine: they are optional. A maintainer may still add them for a release worth calling out.`
    );
  }
}
