#!/usr/bin/env node
/**
 * Writes the licence notices of the code of other people that is in what the
 * CLI ships.
 *
 *   node tools/third-party-notices.mjs --out <file>            the npm package
 *   node tools/third-party-notices.mjs --binary --out <file>   a binary
 *
 * The packages are those of the shipped list (tools/shipped-dependencies.mjs):
 * the ones whose code is in the bundle, read from its source maps, not the ones
 * that package.json names. For the npm package the bundle is dist/, which has
 * to be built. For a binary the bundle of the single executable application is
 * built once more with a source map, and the notice of the Node.js that runs
 * this command, the one that the binary is made of, is added.
 *
 * What the bundled library holds is in the notices file of the installed
 * library, which is added as it is. A package that ships no licence file is
 * listed with what its package.json declares.
 *
 * Outside a release it never fails: when the file cannot be written there is
 * none and a warning says why. With NOTICES_REQUIRED=true, which pipeline.yml
 * sets for the binaries of a release, it fails. The npm package is guarded by
 * `npm-release`, which refuses to publish without the file.
 */
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { packagesOfBuild, unique } from './shipped-dependencies.mjs';

const LIBRARY = '@rockcarver/frodo-lib';
const LIBRARY_NOTICES = `node_modules/${LIBRARY}/THIRD-PARTY-NOTICES.txt`;
const RULE = '='.repeat(79);
const NOTICE = /^(licen[cs]e|copying|notice|unlicense)([-_.][a-z0-9._-]*)?$/i;
const CODE = /\.([cm]?[jt]s|json|map)$/i;

const lines = (text) => text.replace(/\r\n?/g, '\n').trim();

/** The texts of the licence and notice files at the top of a package folder. */
export function noticeTexts(folder) {
  return readdirSync(folder, { withFileTypes: true })
    .filter((e) => e.isFile() && NOTICE.test(e.name) && !CODE.test(e.name))
    .map((e) => e.name)
    .sort()
    .map((name) => lines(readFileSync(join(folder, name), 'utf8')))
    .filter(Boolean);
}

/** What the package.json of a package says about its licence and origin. */
export function describePackage(manifest) {
  const license =
    typeof manifest.license === 'string'
      ? manifest.license
      : (manifest.license?.type ??
        (manifest.licenses ?? []).map((l) => l.type).join(' OR '));
  const source =
    typeof manifest.repository === 'string'
      ? manifest.repository
      : manifest.repository?.url;
  // A name is what a notice needs; an address is left out.
  const author =
    typeof manifest.author === 'string'
      ? manifest.author.replace(/\s*[<(].*$/, '')
      : manifest.author?.name;
  return { license, source, author };
}

/**
 * The third party packages of a build of the CLI, with their notices. Our own
 * packages are not third party; what the library bundles is added from its
 * notices file.
 */
export function entriesOfBuild(root, buildFolder, lock) {
  const folders = new Map();
  for (const [key, entry] of Object.entries(lock.packages)) {
    if (!key.includes('node_modules/') || !entry.version) continue;
    const name =
      entry.name ??
      key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
    folders.set(`${name}@${entry.version}`, key);
  }
  return unique(packagesOfBuild(root, buildFolder, lock))
    .filter((p) => !p.name.startsWith('@rockcarver/'))
    .map((p) => {
      const folder = join(root, folders.get(`${p.name}@${p.version}`));
      const manifest = JSON.parse(
        readFileSync(join(folder, 'package.json'), 'utf8')
      );
      return {
        name: p.name,
        version: p.version,
        ...describePackage(manifest),
        texts: noticeTexts(folder),
      };
    });
}

const byName = (a, b) =>
  a.name.localeCompare(b.name, 'en') ||
  a.version.localeCompare(b.version, 'en', { numeric: true });

const block = (e) =>
  [
    RULE,
    `${e.name} ${e.version}`,
    `Licence: ${e.license || 'not declared'}`,
    ...(e.source ? [`Source: ${e.source}`] : []),
    '-'.repeat(79),
    '',
    e.texts.length > 0
      ? e.texts.join('\n\n')
      : `The package ships no licence file. Its package.json names the licence ${e.license || '(none)'}${e.author ? ` and the author ${e.author}` : ''}.`,
    '',
  ].join('\n');

/**
 * The notices file.
 * @param {string} product name and version of what ships
 * @param {object[]} entries the packages that the CLI bundles itself
 * @param {{version: string, notices: string|null}} library the bundled library
 */
export function render(product, entries, library) {
  return [
    `THIRD-PARTY NOTICES OF ${product}`,
    '',
    `${product} holds code of the ${entries.length} packages below, and what the`,
    `bundled ${LIBRARY} ${library.version} holds, at the end of this file. Each is`,
    'under its own licence. The licence and notice files that a package ships',
    'follow its name.',
    '',
    ...[...entries].sort(byName).map(block),
    RULE,
    RULE,
    `Bundled by ${LIBRARY} ${library.version}`,
    RULE,
    RULE,
    '',
    library.notices
      ? lines(library.notices)
      : `The package of this version of the library holds no notices file.`,
    '',
  ].join('\n');
}

/** The notice of the Node.js that a binary is made of. */
export function nodeNotice(executable, version, platform = process.platform) {
  // The licence file lies beside node.exe on Windows, above bin/ elsewhere.
  const file = join(
    dirname(executable),
    platform === 'win32' ? '.' : '..',
    'LICENSE'
  );
  const found = existsSync(file);
  return {
    found,
    text: [
      RULE,
      `Node.js ${version}`,
      'Source: https://github.com/nodejs/node',
      '-'.repeat(79),
      '',
      found
        ? lines(readFileSync(file, 'utf8'))
        : `The licence of this release, with those of the parts of Node.js, is at https://github.com/nodejs/node/blob/v${version}/LICENSE`,
      '',
    ].join('\n'),
  };
}

/** The packages of the bundle of the single executable application. */
function entriesOfBinary(root, lock) {
  // Inside the repository, so that the paths of its source map hold.
  const folder = mkdtempSync(join(root, 'sea-notices-'));
  try {
    execFileSync(
      'npx',
      [
        'tsdown',
        '--config',
        'tsdown.sea.config.mts',
        '--sourcemap',
        '--out-dir',
        basename(folder),
      ],
      // npx is a .cmd file on Windows; the arguments are fixed.
      { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' }
    );
    return entriesOfBuild(root, basename(folder), lock);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function main(args) {
  const i = args.indexOf('--out');
  if (i < 0 || !args[i + 1]) throw new Error('--out <file> is needed');
  const out = resolve(args[i + 1]);
  const binary = args.includes('--binary');
  // A file of an earlier run must not stand in for one that fails now.
  rmSync(out, { force: true });
  const root = process.cwd();
  const read = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'));
  const { name, version } = read('package.json');
  const lock = read('package-lock.json');

  const entries = binary
    ? entriesOfBinary(root, lock)
    : entriesOfBuild(root, 'dist', lock);
  if (entries.length === 0) throw new Error('the build lists no package');

  const notices = existsSync(join(root, LIBRARY_NOTICES))
    ? readFileSync(join(root, LIBRARY_NOTICES), 'utf8')
    : null;
  const library = {
    version: read(`node_modules/${LIBRARY}/package.json`).version,
    notices,
  };
  if (!notices) {
    console.log(
      `::warning::${LIBRARY} ${library.version} has no notices file, so the notices of what it bundles are missing`
    );
  }

  let text = render(`${name} ${version}`, entries, library);
  if (binary) {
    const node = nodeNotice(process.execPath, process.versions.node);
    if (!node.found) {
      console.log('::warning::no LICENSE file beside this Node.js');
    }
    text += `\n${node.text}`;
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, text);
  console.log(
    `${out}: ${entries.length} packages of the CLI${binary ? ', Node.js' : ''}${notices ? ' and the notices of the library' : ''}`
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    if (process.env.NOTICES_REQUIRED === 'true') {
      console.error(error.message);
      process.exit(1);
    }
    console.log(
      `::warning::the third-party notices were not written: ${error.message}`
    );
  }
}
