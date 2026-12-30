#!/usr/bin/env node
/**
 * Moves the packages of package-lock.json to the newest versions that the
 * declared ranges allow and that are at least 7 days old.
 *
 *   node tools/lockfile-refresh.mjs --out <folder>
 *
 * package.json is not changed and nothing is forced. A package whose locked
 * version came to the branch within those 7 days (a security update, a pin of
 * a fresh release) is not updated, and that version is never moved back: npm
 * would otherwise put an older one in its place. That is read from the history
 * of the lockfile, so the full history is needed. Every version that is new in
 * the result is looked up in the npm registry, and none that is younger than 7
 * days is proposed.
 *
 * npm exempts a held package from the age limit by name, so where it resolves
 * that name anew (a package above it moved and brings its own copy) it takes
 * the newest version of all. Such a name then loses the exemption and npm runs
 * again from the same lockfile. The run fails when a young version is left, and
 * when a place that holds a held version would be gone or hold a lower one.
 *
 * The new lockfile and the text for the pull request are written to <folder>,
 * and only when something changed. `changed` is written to GITHUB_OUTPUT.
 */
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const DAYS = 7;
/** Pinned: the version must know `--min-release-age-exclude`. */
export const NPM = 'npm@11.21.3';
const REGISTRY = 'https://registry.npmjs.org';

/**
 * The installed packages of a lockfile: the name that the tree uses, the name
 * in the registry, and the version.
 */
export function lockedPackages(lock) {
  return Object.entries(lock.packages)
    .filter(([path, entry]) => path.includes('node_modules/') && entry.version)
    .map(([path, entry]) => {
      const name = path.slice(
        path.lastIndexOf('node_modules/') + 'node_modules/'.length
      );
      return { name, real: entry.name ?? name, version: entry.version };
    });
}

const id = (p) => `${p.real}@${p.version}`;

/** The packages of `lock` that `earlier` does not have at that version. */
export function newIn(lock, earlier) {
  const known = new Set(lockedPackages(earlier).map(id));
  return lockedPackages(lock).filter((p) => !known.has(id(p)));
}

/**
 * The arguments of the `npm update` that refreshes all but the held names. The
 * cut does not apply to the `exempt` ones.
 */
export function updateArguments(lock, held, cut, exempt = held) {
  const names = [...new Set(lockedPackages(lock).map((p) => p.name))]
    .filter((name) => !held.includes(name))
    .sort();
  if (names.length === 0) throw new Error('there is no package to update');
  return [
    'update',
    ...names,
    '--package-lock-only',
    '--ignore-scripts',
    `--before=${cut}`,
    // Without this a held version that is younger than the cut is an error.
    ...exempt.map((name) => `--min-release-age-exclude=${name}`),
  ];
}

const parse = (version) => {
  const [core, ...pre] = version.split('+')[0].split('-');
  return { core: core.split('.').map(Number), pre: pre.join('-') };
};

/** Semantic version order (build metadata ignored). */
export function compareVersions(a, b) {
  const [x, y] = [parse(a), parse(b)];
  for (let i = 0; i < 3; i++) {
    if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre.localeCompare(y.pre, 'en', { numeric: true });
}

/**
 * For each package whose set of locked versions differs: the versions before
 * and after, and whether its highest version went down.
 */
export function changes(before, after) {
  const versions = (lock) => {
    const byName = new Map();
    for (const p of lockedPackages(lock)) {
      byName.set(p.real, (byName.get(p.real) ?? new Set()).add(p.version));
    }
    return byName;
  };
  const [old, now] = [versions(before), versions(after)];
  const sorted = (set) => [...(set ?? [])].sort(compareVersions);
  return [...new Set([...old.keys(), ...now.keys()])]
    .sort()
    .map((name) => ({
      name,
      from: sorted(old.get(name)),
      to: sorted(now.get(name)),
    }))
    .filter((c) => c.from.join() !== c.to.join())
    .map((c) => ({
      ...c,
      down:
        c.from.length > 0 &&
        c.to.length > 0 &&
        compareVersions(c.to.at(-1), c.from.at(-1)) < 0,
    }));
}

/** Throws unless the registry says that each version is old enough. */
export async function checkAges(packages, cut, fetchImpl = fetch) {
  const young = [];
  const times = new Map();
  for (const p of packages) {
    if (!times.has(p.real)) {
      const response = await fetchImpl(`${REGISTRY}/${p.real}`, {
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) {
        throw new Error(`${response.status} from the registry for ${p.real}`);
      }
      times.set(p.real, (await response.json()).time);
    }
    const published = Date.parse(times.get(p.real)?.[p.version]);
    // An age that cannot be read counts as too young.
    if (!(published <= Date.parse(cut))) young.push(p);
  }
  if (young.length > 0) {
    const error = new Error(
      `younger than ${DAYS} days, so nothing is proposed: ${[...new Set(young.map(id))].join(', ')}`
    );
    error.young = young;
    throw error;
  }
}

/**
 * The places of `lock` that hold one of `fresh` and that `refreshed` drops,
 * gives to another package or gives a lower version.
 */
function movedBack(lock, refreshed, fresh) {
  return Object.entries(lock.packages)
    .filter(([path, { version }]) =>
      fresh.some((p) => {
        if (p.version !== version) return false;
        if (!path.endsWith(`node_modules/${p.name}`)) return false;
        const now = refreshed.packages[path];
        return (
          !now?.version ||
          (now.name ?? p.name) !== p.real ||
          compareVersions(now.version, version) < 0
        );
      })
    )
    .map(([path, { version }]) => `${path}@${version}`);
}

/**
 * Runs `update`, which starts npm from `lock` every time, until what it
 * resolved is old enough. `fresh` are the versions that are held.
 */
export async function refresh(lock, fresh, cut, update, fetchImpl = fetch) {
  const held = [...new Set(fresh.map((p) => p.name))].sort();
  let exempt = held;
  for (;;) {
    const refreshed = update(updateArguments(lock, held, cut, exempt));
    try {
      await checkAges(newIn(refreshed, lock), cut, fetchImpl);
    } catch (error) {
      const young = new Set(error.young?.flatMap((p) => [p.name, p.real]));
      const names = exempt.filter((name) => young.has(name));
      // Nothing is left to take the exemption from.
      if (names.length === 0) throw error;
      console.log(
        `npm took a young version of ${names.join(', ')}: running it again with the cut applied`
      );
      exempt = exempt.filter((name) => !young.has(name));
      continue;
    }
    // Every held version is checked. The exemption does not stop npm from
    // moving one back when a newer package above it asks for less, and npm
    // matches it by the real name, so an alias has none.
    const back = movedBack(lock, refreshed, fresh);
    if (back.length > 0) {
      throw new Error(
        `npm would move back or drop what came within ${DAYS} days, so nothing is proposed: ${back.join(', ')}`
      );
    }
    return { held, refreshed };
  }
}

/** The body of the pull request. */
export function renderBody(list, held, packageJson) {
  const direct = new Set(
    Object.keys({
      ...packageJson.dependencies,
      ...packageJson.devDependencies,
      ...packageJson.optionalDependencies,
    })
  );
  const show = (versions) => versions.join(', ') || '-';
  const down = list.filter((c) => c.down);
  const rows = list
    .slice(0, 400)
    .map(
      (c) =>
        `| \`${c.name}\` | ${direct.has(c.name) ? 'direct' : ''} | ${show(c.from)} | ${show(c.to)} |`
    );
  return [
    `\`package-lock.json\` refreshed within the ranges of \`package.json\`, with versions that are at least ${DAYS} days old. \`package.json\` is unchanged and nothing was forced.`,
    '',
    'This pull request is never merged automatically. A package that ships is bundled, so look at what changed in it before the merge (core record 0023). It is rebuilt from `main` every week; a commit of your own on the branch stops that.',
    '',
    'It was opened with the `FRODO_CI_PAT` secret, the one the release pipeline pushes with, so that its checks run.',
    '',
    ...(down.length > 0
      ? [
          `**The highest locked version goes down for:** ${down.map((c) => `\`${c.name}\``).join(', ')}. Check that before merging.`,
          '',
        ]
      : []),
    ...(held.length > 0
      ? [
          `Not updated by name, and never moved back, because their locked version is newer than ${DAYS} days on \`main\`: ${held.map((n) => `\`${n}\``).join(', ')}.`,
          '',
        ]
      : []),
    '| Package | | Before | After |',
    '| --- | --- | --- | --- |',
    ...rows,
    ...(list.length > rows.length
      ? ['', `${list.length - rows.length} more are in the diff.`]
      : []),
    '',
  ].join('\n');
}

async function main(args) {
  const i = args.indexOf('--out');
  if (i < 0 || !args[i + 1]) throw new Error('--out <folder> is needed');
  const out = resolve(args[i + 1]);
  const git = (...argv) =>
    execFileSync('git', argv, {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  const read = (file) => JSON.parse(readFileSync(file, 'utf8'));

  const cut = new Date(Date.now() - DAYS * 86_400_000).toISOString();
  const base = git(
    'log',
    '-1',
    '--format=%H',
    `--before=${cut}`,
    'HEAD',
    '--',
    'package-lock.json'
  ).trim();
  if (!base) throw new Error('no lockfile of 7 days ago in the history');
  const original = readFileSync('package-lock.json', 'utf8');
  const lock = JSON.parse(original);
  const earlier = JSON.parse(git('show', `${base}:package-lock.json`));
  const update = (argv) => {
    writeFileSync('package-lock.json', original);
    execFileSync('npx', ['--yes', NPM, ...argv], { stdio: 'inherit' });
    if (git('status', '--porcelain', '--', 'package.json').trim()) {
      throw new Error('npm changed package.json');
    }
    return read('package-lock.json');
  };

  const { held, refreshed } = await refresh(
    lock,
    newIn(lock, earlier),
    cut,
    update
  );
  const list = changes(lock, refreshed);
  const changed = list.length > 0;
  console.log(
    `${list.length} packages changed, ${held.length} held: ${held.join(', ') || 'none'}`
  );
  if (changed) {
    mkdirSync(out, { recursive: true });
    copyFileSync('package-lock.json', join(out, 'package-lock.json'));
    writeFileSync(
      join(out, 'body.md'),
      renderBody(list, held, read('package.json'))
    );
  }
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
