import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from '@jest/globals';
import {
  checkReleaseBuild,
  MARKERS,
  packagesIn,
  REFUSAL,
} from '../../tools/check-release-build.mjs';

/**
 * What is published holds no record and replay of HTTP traffic (FRODO_MOCK),
 * and a clone and the binary of the tests do (core record 0038). This test pins
 * the two bundler configs, the release jobs of .github/workflows/pipeline.yml
 * and tools/check-release-build.mjs, which those jobs run on the real builds.
 */

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const PACKAGES = [
  '@pollyjs/adapter-node-http',
  '@pollyjs/core',
  '@pollyjs/persister-fs',
];

const made = [];
const makeTemp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-check-'));
  made.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

describe('the packages of record and replay', () => {
  it('are development dependencies, and nothing is a dependency', () => {
    const pkg = JSON.parse(read('package.json'));
    for (const name of PACKAGES) {
      expect(Object.keys(pkg.devDependencies)).toContain(name);
    }
    expect(Object.keys(pkg.dependencies ?? {})).toEqual([]);
  });

  it.each(['tsdown.config.ts', 'tsdown.sea.config.mts'])(
    'are the list that %s leaves out of its bundle',
    (file) => {
      const list = /const recordReplayPackages = \[([^\]]*)\]/.exec(read(file));
      expect(list).not.toBeNull();
      expect([...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1])).toEqual(
        PACKAGES
      );
    }
  );

  it('are left out of the binary only when FRODO_RELEASE_BUILD is 1', () => {
    const config = read('tsdown.sea.config.mts');
    expect(config).toContain(
      "const release = process.env.FRODO_RELEASE_BUILD === '1';"
    );
    expect(config).toContain(
      'neverBundle: release ? recordReplayPackages : []'
    );
    expect(read('tsdown.config.ts')).toContain(
      'neverBundle: [...devDeps, ...recordReplayPackages]'
    );
  });

  it.each(Object.entries(MARKERS))(
    'still hold the text that the release check looks for in %s',
    (name, text) => {
      // A release check that looks for a text that the package no longer holds
      // would pass a binary that holds the package.
      const fromRoot = createRequire(path.join(ROOT, 'package.json'));
      const entry = PACKAGES.includes(name)
        ? fromRoot.resolve(name)
        : createRequire(fromRoot.resolve('@pollyjs/adapter-node-http')).resolve(
            name
          );
      expect(fs.readFileSync(entry).includes(text)).toBe(true);
      expect(packagesIn(Buffer.from(`x = "${text}";`))).toEqual([name]);
    }
  );
});

describe('the release check', () => {
  /**
   * A made up dist/: its launch.cjs logs in like the CLI. `onMock` is what it
   * does when FRODO_MOCK is set, `onLive` when it is not.
   */
  const build = ({ onMock = 'refuse', onLive = 'send', extra = '' } = {}) => {
    const dir = makeTemp();
    const send = `require('node:http').request(process.argv[3], { method: 'POST' }, (r) => { r.resume(); r.on('end', () => process.exit(1)); }).end();`;
    const does = {
      send,
      refuse: `console.error('FRODO_MOCK is set, but ${REFUSAL}'); process.exit(1);`,
      silent: `process.exit(1);`,
      succeed: `console.log('${REFUSAL}'); process.exit(0);`,
      both: `console.error('${REFUSAL}'); ${send}`,
    };
    fs.writeFileSync(
      path.join(dir, 'launch.cjs'),
      `${extra}\nif (process.env.FRODO_MOCK) { ${does[onMock]} } else { ${does[onLive]} }\n`
    );
    return path.join(dir, 'launch.cjs');
  };

  it('passes a build that refuses FRODO_MOCK and reaches the server without it', async () => {
    expect(await checkReleaseBuild(build())).toEqual([]);
  });

  it('fails a build that holds a package of record and replay', async () => {
    const problems = await checkReleaseBuild(
      build({ extra: `// ${MARKERS['@pollyjs/core']}` })
    );
    expect(problems).toEqual([
      'the build holds record and replay: @pollyjs/core',
    ]);
  });

  it('looks at every .cjs file of dist/', async () => {
    const entry = build();
    fs.mkdirSync(path.join(path.dirname(entry), 'chunks'));
    fs.writeFileSync(
      path.join(path.dirname(entry), 'chunks/a.cjs'),
      `// ${MARKERS['@pollyjs/adapter']}`
    );
    expect(await checkReleaseBuild(entry)).toEqual([
      'the build holds record and replay: @pollyjs/adapter',
    ]);
  });

  it.each([
    ['sends a request', 'both', /with FRODO_MOCK=1: 1 requests were sent/],
    ['succeeds', 'succeed', /with FRODO_MOCK=1: the command succeeded/],
    ['does not say why', 'silent', /with FRODO_MOCK=1: it does not say/],
  ])(
    'fails a build that %s with FRODO_MOCK set',
    async (_, onMock, problem) => {
      const problems = await checkReleaseBuild(build({ onMock }));
      expect(problems.join('\n')).toMatch(problem);
      expect(problems.join('\n')).toMatch(/with FRODO_MOCK=record:/);
    }
  );

  it('fails when no request reaches the server without FRODO_MOCK', async () => {
    const problems = await checkReleaseBuild(build({ onLive: 'silent' }));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/without FRODO_MOCK: no request reached/);
  });

  it('fails for a build that is not there', async () => {
    expect(await checkReleaseBuild('no/such/frodo')).toEqual([
      'no/such/frodo does not exist',
    ]);
  });
});

describe('the release workflow', () => {
  const workflow = read('.github/workflows/pipeline.yml');
  /** The text of one job, from its key to the next job. */
  const job = (id) => {
    const lines = workflow.split('\n');
    const start = lines.indexOf(`  ${id}:`);
    const end = lines.findIndex(
      (l, i) => i > start && /^ {2}[A-Za-z0-9_-]+:\s*$/.test(l)
    );
    expect(start).toBeGreaterThan(-1);
    return lines.slice(start, end < 0 ? undefined : end).join('\n');
  };
  const binaryJobs = [
    ...workflow.matchAll(/^ {2}([a-z0-9-]+-binary-release):\s*$/gm),
  ].map((m) => m[1]);

  it('has the five jobs that build a release binary', () => {
    expect(binaryJobs.sort()).toEqual([
      'linux-arm64-binary-release',
      'linux-x64-binary-release',
      'macos-arm64-binary-release',
      'macos-intel-binary-release',
      'windows-x64-binary-release',
    ]);
  });

  it.each(binaryJobs)(
    'builds the binary of %s without record and replay and checks it',
    (id) => {
      const text = job(id);
      // for the whole job: the binary and the notices are built from one config
      expect(text).toMatch(
        /^ {4}env:\n(?: {6}#.*\n)* {6}FRODO_RELEASE_BUILD: '1'$/m
      );
      const checked = text.search(
        /run: node tools\/check-release-build\.mjs dist-sea\/frodo(\.exe)?$/m
      );
      expect(checked).toBeGreaterThan(text.indexOf('npm run build:'));
      expect(checked).toBeLessThan(text.indexOf('actions/upload-artifact'));
    }
  );

  it('checks the npm package as the build job made it', () => {
    // npm-release publishes dist/ of the build artifact and needs this job
    const text = job('linux-x64-binary-release');
    const checked = text.indexOf(
      'run: node tools/check-release-build.mjs dist/launch.cjs'
    );
    expect(checked).toBeGreaterThan(text.indexOf('actions/download-artifact'));
    expect(checked).toBeLessThan(text.indexOf('npm run build:binary'));
    expect(job('npm-release')).toContain('linux-x64-binary-release,');
    expect(job('build')).toMatch(/^ {12}tools\/check-release-build\.mjs$/m);
  });

  it('runs the tests on a binary that holds record and replay', () => {
    for (const id of ['test', 'test-refresh']) {
      expect(job(id)).not.toContain('FRODO_RELEASE_BUILD');
    }
    expect(workflow).not.toMatch(/^ {2}FRODO_RELEASE_BUILD/m);
  });
});
