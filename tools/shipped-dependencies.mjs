#!/usr/bin/env node
/**
 * What the CLI ships of other people's code, and whether any of it has a
 * published advisory.
 *
 *   node tools/shipped-dependencies.mjs check --out <folder> --binaries <folder>
 *   node tools/shipped-dependencies.mjs report --findings <folder>/findings.json [--dry-run]
 *
 * `check` needs both bundles with source maps, built as for a release (the
 * binaries hold no record and replay, core record 0038):
 *
 *   npx tsdown && FRODO_RELEASE_BUILD=1 npx tsdown --config tsdown.sea.config.mts --sourcemap
 *
 * The list of packages comes from the source maps, so it holds the packages
 * whose code is in the shipped files, whatever section of package.json names
 * them (all of them are development dependencies here). The library is one
 * file in those maps, so what it bundles is read from the source map of the
 * installed library and the lockfile of its release tag. `--binaries` holds the
 * executables of the latest release, unpacked: the Node.js version inside each
 * one is compared with the security releases of nodejs.org.
 *
 * The result is a CycloneDX file and the advisories that https://osv.dev lists
 * for those versions; only public package names and versions are sent there.
 * `report` keeps one GitHub issue in step with the findings and closes it when
 * there are none.
 *
 * Nothing here runs for a pull request or a release, and a finding is not a
 * failure. The command fails only when the check could not be made, and then
 * the issue stays as it is.
 */
import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join, posix, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

export const MARKER = '<!-- shipped-dependencies -->';
export const TITLE = 'Shipped dependencies with published advisories';
export const LABEL = 'no-auto-processing';
const OSV = 'https://api.osv.dev/v1';
const LIBRARY = '@rockcarver/frodo-lib';
const NODE_RELEASES = 'https://nodejs.org/dist/index.json';
const NODE_SOURCE = 'https://nodejs.org/download/release/v';
// A body of an issue holds 65536 characters.
const ROWS = 100;

/**
 * The folder of the package that a path of a source map lies in, in the form of
 * the lockfile (`node_modules/a/node_modules/@b/c`), or null for a file that
 * belongs to no package.
 */
export function packagePathOf(source) {
  const parts = source.split('/');
  let i = parts.indexOf('node_modules');
  if (i < 0) return null;
  const taken = [];
  while (parts[i] === 'node_modules') {
    const length = parts[i + 1]?.startsWith('@') ? 2 : 1;
    const name = parts.slice(i + 1, i + 1 + length);
    if (name.length !== length || name.some((part) => !part)) return null;
    taken.push('node_modules', ...name);
    i += 1 + length;
  }
  return taken.join('/');
}

/**
 * The packages behind the sources of one source map.
 * @param {string[]} sources the `sources` of the map
 * @param {string} folder the folder of the map, relative to the folder that the lockfile is in
 * @param {{packages: object}} lock the lockfile that the build installed from
 * @returns {{name: string, version: string}[]}
 */
export function packagesOfSources(sources, folder, lock) {
  const found = [];
  for (const source of sources) {
    const path = posix.normalize(posix.join(folder, source));
    if (!path.split('/').includes('node_modules')) continue;
    const key = path.startsWith('node_modules/') ? packagePathOf(path) : null;
    const entry =
      key && Object.hasOwn(lock.packages, key) ? lock.packages[key] : null;
    // A package that cannot be named must stop the check, not drop out of it.
    if (!entry?.version) {
      throw new Error(`${source} is in the build but not in the lockfile`);
    }
    found.push({
      name:
        entry.name ??
        key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length),
      version: entry.version,
    });
  }
  return found;
}

/**
 * Each `name@version` once, in a stable order, with everything that brings it
 * (`from`).
 */
export function unique(packages) {
  const byId = new Map();
  for (const p of packages) {
    const id = `${p.name}@${p.version}`;
    const known = byId.get(id);
    byId.set(id, {
      ...p,
      from: [...new Set([...(known?.from ?? []), ...(p.from ?? [])])],
    });
  }
  return [...byId.keys()].sort().map((id) => byId.get(id));
}

/** The source maps of the JavaScript files below a folder. */
export function sourceMaps(folder) {
  return readdirSync(folder, { recursive: true })
    .map(String)
    .filter((file) => /\.[cm]?js\.map$/.test(file))
    .map((file) => join(folder, file))
    .sort();
}

/** The packages whose code is in the files below `folder` (a build output). */
export function packagesOfBuild(root, folder, lock) {
  const maps = sourceMaps(join(root, folder));
  if (maps.length === 0) throw new Error(`no source map below ${folder}/`);
  return maps.flatMap((file) =>
    packagesOfSources(
      JSON.parse(readFileSync(file, 'utf8')).sources,
      posix.dirname(relative(root, file).split(sep).join('/')),
      lock
    )
  );
}

const purl = ({ name, version }) =>
  `pkg:npm/${name.replace(/^@/, '%40')}@${encodeURIComponent(version)}`;

const component = (p, type) => {
  const scoped = p.name.startsWith('@') ? p.name.split('/') : null;
  return {
    type,
    ...(scoped ? { group: scoped[0], name: scoped[1] } : { name: p.name }),
    version: p.version,
    purl: purl(p),
    'bom-ref': purl(p),
  };
};

/**
 * A CycloneDX 1.5 document of the shipped packages of `product` and of the
 * Node.js versions that its binaries hold.
 */
export function cyclonedx(product, packages, nodes = [], now = new Date()) {
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: `urn:uuid:${randomUUID()}`,
    version: 1,
    metadata: {
      timestamp: now.toISOString(),
      component: component(product, 'library'),
    },
    components: [
      ...packages.map((p) => component(p, 'library')),
      ...nodes.map((version) => ({
        type: 'platform',
        name: 'node',
        version,
        purl: `pkg:generic/node@${version}`,
        'bom-ref': `pkg:generic/node@${version}`,
      })),
    ],
  };
}

async function fetchJson(fetchImpl, url, init, attempts = 3) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetchImpl(url, {
        ...init,
        signal: AbortSignal.timeout(60_000),
      });
      if (!response.ok) {
        throw new Error(`${response.status} from ${url}`);
      }
      return await response.json();
    } catch (error) {
      if (attempt >= attempts) throw error;
      await new Promise((done) => setTimeout(done, attempt * 2000));
    }
  }
}

/**
 * The advisories that OSV lists for the packages, withdrawn ones left out.
 * @returns {Promise<{id: string, name: string, version: string, severity: string, summary: string, fixed: string[]}[]>}
 */
export async function findAdvisories(packages, fetchImpl = fetch) {
  const post = (body) =>
    fetchJson(fetchImpl, `${OSV}/querybatch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  const hits = [];
  let pending = packages.map((p) => ({ p, token: undefined }));
  while (pending.length > 0) {
    const batch = pending.slice(0, 500);
    pending = pending.slice(500);
    const { results } = await post({
      queries: batch.map(({ p, token }) => ({
        package: { ecosystem: 'npm', name: p.name },
        version: p.version,
        ...(token ? { page_token: token } : {}),
      })),
    });
    if (!Array.isArray(results) || results.length !== batch.length) {
      throw new Error('OSV did not answer every query');
    }
    results.forEach((result, i) => {
      for (const vuln of result.vulns ?? []) {
        hits.push({ id: vuln.id, p: batch[i].p });
      }
      if (result.next_page_token) {
        pending.push({ p: batch[i].p, token: result.next_page_token });
      }
    });
  }

  const details = new Map();
  const findings = [];
  for (const { id, p } of hits) {
    if (!details.has(id)) {
      details.set(
        id,
        await fetchJson(fetchImpl, `${OSV}/vulns/${encodeURIComponent(id)}`, {})
      );
    }
    const vuln = details.get(id);
    if (vuln.withdrawn) continue;
    const fixed = (vuln.affected ?? [])
      .filter(
        (a) => a.package?.ecosystem === 'npm' && a.package?.name === p.name
      )
      .flatMap((a) => a.ranges ?? [])
      .flatMap((range) => range.events ?? [])
      .map((event) => event.fixed)
      .filter(Boolean);
    findings.push({
      id,
      name: p.name,
      version: p.version,
      severity: id.startsWith('MAL-')
        ? 'MALICIOUS'
        : (vuln.database_specific?.severity ?? 'UNKNOWN'),
      summary: vuln.summary ?? '',
      fixed: [...new Set(fixed)],
      from: p.from ?? [],
    });
  }
  return findings.sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
}

/**
 * What the installed library bundles: the sources of its source map, with the
 * versions of the lockfile that its release was built from.
 */
export async function packagesOfLibrary(root, fetchImpl = fetch) {
  const folder = join(root, 'node_modules', LIBRARY);
  const { version } = JSON.parse(
    readFileSync(join(folder, 'package.json'), 'utf8')
  );
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version)) {
    throw new Error(
      `the installed library has no released version: ${version}`
    );
  }
  const lock = await fetchJson(
    fetchImpl,
    `https://raw.githubusercontent.com/rockcarver/frodo-lib/v${version}/package-lock.json`,
    {}
  );
  if (lock.version !== version) {
    throw new Error(`the lockfile of v${version} says ${lock.version}`);
  }
  const packages = packagesOfBuild(folder, 'dist', lock);
  if (packages.length === 0) throw new Error('the library lists no package');
  return { version, packages };
}

/** The version of the Node.js that an executable is made of. */
export function nodeVersionOf(executable, name) {
  const found = new Set();
  for (
    let i = executable.indexOf(NODE_SOURCE);
    i >= 0;
    i = executable.indexOf(NODE_SOURCE, i + 1)
  ) {
    const start = i + NODE_SOURCE.length;
    const rest = executable.toString('latin1', start, start + 24);
    const version = /^(\d+\.\d+\.\d+)\//.exec(rest);
    if (version) found.add(version[1]);
  }
  if (found.size !== 1) {
    throw new Error(
      `${name}: expected one Node.js version, found ${[...found].join(', ') || 'none'}`
    );
  }
  return [...found][0];
}

/** Which of the executables of a folder holds which Node.js version. */
export function nodeVersions(folder) {
  const names = readdirSync(folder).sort();
  if (names.length === 0) throw new Error(`no executable in ${folder}`);
  const versions = new Map();
  for (const name of names) {
    const version = nodeVersionOf(readFileSync(join(folder, name)), name);
    versions.set(version, [...(versions.get(version) ?? []), name]);
  }
  return versions;
}

const numbers = (version) => version.replace(/^v/, '').split('.').map(Number);
const newer = (a, b) => {
  const [x, y] = [numbers(a), numbers(b)];
  const i = x.findIndex((part, n) => part !== y[n]);
  return i >= 0 && x[i] > y[i];
};

/**
 * For each Node.js version of the binaries, the latest security release of its
 * major that it does not contain, if there is one.
 * @param {Map<string, string[]>} versions version to binaries
 * @param {{version: string, date: string, security: boolean}[]} index https://nodejs.org/dist/index.json
 */
export function nodeFindings(versions, index) {
  const findings = [];
  for (const [version, binaries] of versions) {
    // A version that the list does not know cannot be judged.
    if (!index.some((release) => release.version === `v${version}`)) {
      throw new Error(`nodejs.org lists no release ${version}`);
    }
    const missed = index
      .filter(
        (release) =>
          release.security &&
          numbers(release.version)[0] === numbers(version)[0] &&
          newer(release.version, version)
      )
      .sort((a, b) => (newer(a.version, b.version) ? -1 : 1))[0];
    if (!missed) continue;
    const fixed = missed.version.replace(/^v/, '');
    findings.push({
      id: `node-security-release-${fixed}`,
      name: 'node',
      version,
      severity: 'SECURITY RELEASE',
      summary: `Node.js ${fixed} of ${missed.date} is a security release`,
      fixed: [fixed],
      from: binaries,
      url: `https://nodejs.org/en/blog/release/v${fixed}`,
    });
  }
  return findings;
}

/** What makes a finding the same finding on another day. */
export const keyOf = (f) => `${f.id} ${f.name}@${f.version}`;

/**
 * Text from outside, made safe for a cell of an issue: in code formatting
 * nothing is a mention, a link or markup.
 */
export function cell(text) {
  const plain = String(text ?? '')
    .replace(/[`|\s]+/g, ' ')
    .trim()
    .slice(0, 200);
  return plain ? `\`${plain}\`` : '';
}

/** The one address other than OSV that a finding may link to. */
const NODE_RELEASE_NOTES =
  /^https:\/\/nodejs\.org\/en\/blog\/release\/v\d+\.\d+\.\d+$/;

/**
 * The link of an advisory. The report reads the findings from a file that a job
 * wrote which had run third party code, so neither the id nor the address is
 * taken into a link unless it has the expected form.
 */
function advisory(f) {
  if (!/^[A-Za-z0-9._-]+$/.test(f.id)) return cell(f.id);
  if (f.url === undefined) {
    return `[${f.id}](https://osv.dev/vulnerability/${f.id})`;
  }
  return typeof f.url === 'string' && NODE_RELEASE_NOTES.test(f.url)
    ? `[${f.id}](${f.url})`
    : cell(f.id);
}

/** The body of the issue. It holds no date, so it changes only when the findings do. */
export function renderBody(findings) {
  const keys = JSON.stringify(findings.map(keyOf)).replaceAll('>', '\\u003e');
  const head = [MARKER, `<!-- findings: ${keys} -->`, ''];
  if (findings.length === 0) {
    return [
      ...head,
      'No shipped package has a published advisory, and the Node.js of the binaries misses no security release.',
      '',
    ].join('\n');
  }
  const more = findings.length - ROWS;
  return [
    ...head,
    'Code of these packages is part of what the CLI ships, as built from `main`, and https://osv.dev lists an advisory for the version. A row for `node` means that the binaries of the latest release hold a Node.js without a security release of nodejs.org.',
    '',
    '| Package | Version | Advisory | Severity | Fixed in | Brought by | Summary |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...findings
      .slice(0, ROWS)
      .map(
        (f) =>
          `| ${cell(f.name)} | ${cell(f.version)} | ${advisory(f)} | ${cell(f.severity)} | ${cell(f.fixed.join(', ')) || 'no fixed version yet'} | ${cell((f.from ?? []).join(', '))} | ${cell(f.summary)} |`
      ),
    ...(more > 0
      ? ['', `${more} more are in the artifact of the workflow run.`]
      : []),
    '',
    'The workflow `Shipped dependencies` writes this issue, updates it every day and closes it when nothing is left. Nothing here blocks a pull request or a release. If a maintainer closes it, it stays closed until a finding appears that it does not list yet.',
    '',
  ].join('\n');
}

/** The findings that a body of this issue lists. */
export function listedKeys(body) {
  // A body that a person edited in the browser has CR LF line breaks.
  const match = /^<!-- findings: (\[.*\]) -->\r?$/m.exec(body ?? '');
  if (!match) return [];
  try {
    const keys = JSON.parse(match[1]);
    return Array.isArray(keys) ? keys : [];
  } catch {
    return [];
  }
}

/**
 * What to do with the issue.
 * @param {{number: number, state: string, body: string}|null} issue the issue of this check, if there is one
 */
export function plan(issue, findings) {
  const body = renderBody(findings);
  if (!issue) {
    return findings.length === 0
      ? []
      : [{ op: 'create', title: TITLE, body, labels: [LABEL] }];
  }
  const number = issue.number;
  const open = issue.state === 'open';
  const listed = new Set(listedKeys(issue.body));
  const added = findings.filter((f) => !listed.has(keyOf(f)));
  const change = {};
  // GitHub stores line breaks of a body that was edited by hand as CR LF.
  if ((issue.body ?? '').replaceAll('\r\n', '\n') !== body) change.body = body;
  const operations = [];
  if (findings.length === 0 && open) {
    change.state = 'closed';
    change.state_reason = 'completed';
    operations.push({
      op: 'comment',
      number,
      body: 'Nothing that ships has a finding any more.',
    });
  } else if (added.length > 0) {
    if (!open) change.state = 'open';
    operations.push({
      op: 'comment',
      number,
      body: [
        'New since the last check:',
        '',
        ...added
          .slice(0, ROWS)
          .map((f) => `- ${cell(`${f.name}@${f.version}`)}: ${advisory(f)}`),
      ].join('\n'),
    });
  }
  if (Object.keys(change).length > 0) {
    operations.unshift({ op: 'update', number, ...change });
  }
  return operations;
}

/** The calls of the GitHub REST API that the report needs. */
export function issues(repository, token, fetchImpl = fetch) {
  const call = async (method, path, body) => {
    const response = await fetchImpl(
      `https://api.github.com/repos/${repository}${path}`,
      {
        method,
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(60_000),
      }
    );
    if (!response.ok) {
      throw new Error(`${method} ${path}: ${response.status}`);
    }
    return response.json();
  };
  return {
    /** The issue of this check: the open one, else the newest. */
    async find() {
      const found = [];
      for (let page = 1; ; page++) {
        const list = await call(
          'GET',
          `/issues?state=all&labels=${LABEL}&creator=${encodeURIComponent('github-actions[bot]')}&per_page=100&page=${page}`
        );
        found.push(
          ...list.filter((i) => !i.pull_request && i.body?.startsWith(MARKER))
        );
        if (list.length < 100) break;
      }
      found.sort(
        (a, b) =>
          Number(b.state === 'open') - Number(a.state === 'open') ||
          b.number - a.number
      );
      return found[0] ?? null;
    },
    async apply({ op, number, ...fields }) {
      if (op === 'create') return call('POST', '/issues', fields);
      if (op === 'update') return call('PATCH', `/issues/${number}`, fields);
      return call('POST', `/issues/${number}/comments`, fields);
    },
  };
}

/** The findings of a result file of `check`; refuses anything else. */
export function readResult(file) {
  const result = JSON.parse(readFileSync(file, 'utf8'));
  if (!(result.packages > 0) || !Array.isArray(result.findings)) {
    throw new Error(`${file} is not the result of a check`);
  }
  return result;
}

const summary = (text) => {
  console.log(text);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  }
};

async function check(root, out, binaries) {
  const read = (file) => JSON.parse(readFileSync(join(root, file), 'utf8'));
  const { name, version } = read('package.json');
  const lock = read('package-lock.json');
  // The npm package is dist/, the binaries are made of dist-sea/.
  const own = ['dist', 'dist-sea'].flatMap((folder) =>
    packagesOfBuild(root, folder, lock)
  );
  if (own.length === 0) throw new Error('the build lists no package');
  const library = await packagesOfLibrary(root);
  const packages = unique([
    ...own.map((p) => ({ ...p, from: ['frodo-cli'] })),
    ...library.packages.map((p) => ({
      ...p,
      from: [`frodo-lib ${library.version}`],
    })),
  ]);
  const nodes = nodeVersions(binaries);
  mkdirSync(out, { recursive: true });
  writeFileSync(
    join(out, 'shipped.cdx.json'),
    `${JSON.stringify(cyclonedx({ name, version }, packages, [...nodes.keys()]), null, 2)}\n`
  );
  const findings = [
    ...(await findAdvisories(packages)),
    ...nodeFindings(nodes, await fetchJson(fetch, NODE_RELEASES, {})),
  ];
  writeFileSync(
    join(out, 'findings.json'),
    `${JSON.stringify({ packages: packages.length, findings }, null, 2)}\n`
  );
  summary(
    `${packages.length} shipped packages (library ${library.version}), Node.js of the binaries ${[...nodes.keys()].join(', ')}, ${findings.length} findings.` +
      findings
        .map((f) => `\n- ${cell(`${f.name}@${f.version}`)} ${f.id}`)
        .join('')
  );
}

async function report(file, dryRun) {
  const { findings } = readResult(file);
  const { GITHUB_REPOSITORY: repository, GITHUB_TOKEN: token } = process.env;
  if (!repository || !token) {
    throw new Error('GITHUB_REPOSITORY and GITHUB_TOKEN are needed');
  }
  const api = issues(repository, token);
  const operations = plan(await api.find(), findings);
  if (operations.length === 0) summary('The issue needs no change.');
  for (const operation of operations) {
    summary(`${dryRun ? 'Would ' : ''}${operation.op} the issue.`);
    if (!dryRun) await api.apply(operation);
  }
}

async function main(args) {
  const [command, ...rest] = args;
  const option = (name) => {
    const i = rest.indexOf(name);
    if (i < 0 || !rest[i + 1]) throw new Error(`${name} <value> is needed`);
    return rest[i + 1];
  };
  if (command === 'check') {
    await check(
      process.cwd(),
      resolve(option('--out')),
      resolve(option('--binaries'))
    );
  } else if (command === 'report') {
    await report(resolve(option('--findings')), rest.includes('--dry-run'));
  } else {
    throw new Error(
      'use: check --out <folder> --binaries <folder> | report --findings <file>'
    );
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
