import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from '@jest/globals';
import {
  cell,
  cyclonedx,
  findAdvisories,
  issues,
  listedKeys,
  nodeFindings,
  nodeVersionOf,
  nodeVersions,
  packagesOfBuild,
  packagesOfLibrary,
  packagesOfSources,
  plan,
  readResult,
  renderBody,
  unique,
} from '../../tools/shipped-dependencies.mjs';

/**
 * tools/shipped-dependencies.mjs lists the third party packages whose code is
 * in what the CLI ships (its own bundles and the bundled library), asks OSV
 * about their versions, compares the Node.js inside the released binaries with
 * the security releases of nodejs.org and keeps one issue in step with the
 * answer (workflow "Shipped dependencies"). This test runs its parts with a
 * made up build, OSV and GitHub. What would be worst is a check that says
 * "clean" about something it did not look at, or that closes the issue because
 * something failed: the refusals below are about that.
 */

const made = [];
const makeTemp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shipped-'));
  made.push(dir);
  return dir;
};
const write = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};
afterAll(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

const lock = {
  packages: {
    'node_modules/a': { version: '1.0.0' },
    'node_modules/@scope/b': { version: '2.0.0' },
  },
};

/** A fetch that answers each call with what `answer` returns for it. */
function fakeFetch(answer) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({
      url,
      method: init.method ?? 'GET',
      body: init.body ? JSON.parse(init.body) : undefined,
    });
    const value = answer(url, init);
    return {
      ok: value !== 404,
      status: value === 404 ? 404 : 200,
      json: async () => value,
    };
  };
  return { impl, calls };
}

const finding = (id, more = {}) => ({
  id,
  name: 'a',
  version: '1.0.0',
  severity: 'MODERATE',
  summary: 'something',
  fixed: ['1.0.1'],
  from: ['frodo-cli'],
  ...more,
});

describe('the list of shipped packages', () => {
  it('takes name and version from the lockfile, seen from the folder of the map', () => {
    expect(
      packagesOfSources(
        [
          '../src/app.ts',
          '../node_modules/a/index.js',
          '../node_modules/@scope/b/x.js',
        ],
        'dist',
        lock
      )
    ).toEqual([
      { name: 'a', version: '1.0.0' },
      { name: '@scope/b', version: '2.0.0' },
    ]);
  });

  it('refuses a package that the lockfile does not name instead of leaving it out', () => {
    expect(() =>
      packagesOfSources(['../node_modules/unknown/x.js'], 'dist', lock)
    ).toThrow('not in the lockfile');
  });

  it('reads the JavaScript maps of a bundle folder and refuses a folder without one', () => {
    const root = makeTemp();
    write(
      path.join(root, 'dist-sea/app.cjs.map'),
      JSON.stringify({ sources: ['../node_modules/a/index.js'] })
    );
    write(
      path.join(root, 'dist-sea/app.d.cts.map'),
      JSON.stringify({ sources: ['../node_modules/unknown/x.d.ts'] })
    );
    expect(packagesOfBuild(root, 'dist-sea', lock)).toEqual([
      { name: 'a', version: '1.0.0' },
    ]);
    fs.mkdirSync(path.join(root, 'dist'));
    expect(() => packagesOfBuild(root, 'dist', lock)).toThrow('no source map');
  });

  it('adds what the installed library bundles, with the lockfile of its release', async () => {
    const root = makeTemp();
    const library = path.join(root, 'node_modules/@rockcarver/frodo-lib');
    write(
      path.join(library, 'package.json'),
      JSON.stringify({ version: '5.0.0-7' })
    );
    write(
      path.join(library, 'dist/index.mjs.map'),
      JSON.stringify({ sources: ['../node_modules/a/index.js'] })
    );
    const { impl, calls } = fakeFetch(() => ({ version: '5.0.0-7', ...lock }));
    await expect(packagesOfLibrary(root, impl)).resolves.toEqual({
      version: '5.0.0-7',
      packages: [{ name: 'a', version: '1.0.0' }],
    });
    expect(calls[0].url).toBe(
      'https://raw.githubusercontent.com/rockcarver/frodo-lib/v5.0.0-7/package-lock.json'
    );
    await expect(
      packagesOfLibrary(
        root,
        fakeFetch(() => ({ version: '5.0.0-8', ...lock })).impl
      )
    ).rejects.toThrow('says 5.0.0-8');
  });

  it('lists each version once and keeps everything that brings it', () => {
    expect(
      unique([
        { name: 'a', version: '1.0.0', from: ['frodo-lib 1'] },
        { name: 'a', version: '1.0.0', from: ['frodo-cli'] },
        { name: 'a', version: '1.0.0', from: ['frodo-cli'] },
      ])
    ).toEqual([
      { name: 'a', version: '1.0.0', from: ['frodo-lib 1', 'frodo-cli'] },
    ]);
  });

  it('is written as CycloneDX, the Node.js of the binaries included', () => {
    const bom = cyclonedx(
      { name: '@rockcarver/x', version: '1.0.0' },
      [{ name: '@scope/b', version: '2.0.0' }],
      ['26.1.0']
    );
    expect(bom.bomFormat).toBe('CycloneDX');
    expect(bom.components.map((c) => c.purl)).toEqual([
      'pkg:npm/%40scope/b@2.0.0',
      'pkg:generic/node@26.1.0',
    ]);
  });
});

describe('the Node.js of the binaries', () => {
  const binary = (version) =>
    Buffer.from(
      `\0\x01https://nodejs.org/download/release/v${version}/\0https://nodejs.org/download/release/v${version}/node.tar.gz`
    );

  it('is read from each executable', () => {
    const dir = makeTemp();
    write(path.join(dir, 'linux'), binary('26.1.0'));
    write(path.join(dir, 'macos'), binary('26.2.0'));
    write(path.join(dir, 'windows'), binary('26.2.0'));
    expect([...nodeVersions(dir)]).toEqual([
      ['26.1.0', ['linux']],
      ['26.2.0', ['macos', 'windows']],
    ]);
  });

  it.each([
    ['holds none', Buffer.from('nothing here')],
    [
      'holds two',
      Buffer.concat([binary('26.1.0'), Buffer.from('\0'), binary('26.2.0')]),
    ],
  ])('is refused when an executable %s', (_, content) => {
    expect(() => nodeVersionOf(content, 'frodo')).toThrow(
      'expected one Node.js version'
    );
  });

  it('is refused when there is no executable', () => {
    expect(() => nodeVersions(makeTemp())).toThrow('no executable');
  });

  const index = [
    { version: 'v27.0.1', date: '2026-04-05', security: true },
    { version: 'v26.10.0', date: '2026-04-04', security: false },
    { version: 'v26.9.0', date: '2026-04-03', security: true },
    { version: 'v26.2.0', date: '2026-04-02', security: true },
    { version: 'v26.1.0', date: '2026-04-01', security: false },
  ];

  it('is a finding when it misses a security release of its major, the latest one', () => {
    const found = nodeFindings(
      new Map([
        ['26.1.0', ['linux']],
        ['26.9.0', ['macos']],
        ['26.10.0', ['windows']],
      ]),
      index
    );
    expect(found).toEqual([
      expect.objectContaining({
        id: 'node-security-release-26.9.0',
        name: 'node',
        version: '26.1.0',
        fixed: ['26.9.0'],
        from: ['linux'],
        url: 'https://nodejs.org/en/blog/release/v26.9.0',
      }),
    ]);
  });

  it('cannot be judged when nodejs.org does not list it', () => {
    expect(() => nodeFindings(new Map([['28.0.0', ['linux']]]), index)).toThrow(
      'lists no release 28.0.0'
    );
  });
});

describe('the advisories', () => {
  it('name the fix and what brings the package, and leave withdrawn ones out', async () => {
    const { impl } = fakeFetch((url) => {
      if (url.endsWith('/querybatch')) {
        return { results: [{ vulns: [{ id: 'G-1' }, { id: 'G-2' }] }] };
      }
      return url.endsWith('G-2')
        ? { id: 'G-2', withdrawn: '2026-01-01T00:00:00Z' }
        : {
            id: 'G-1',
            affected: [
              {
                package: { ecosystem: 'npm', name: 'a' },
                ranges: [{ events: [{ fixed: '1.0.1' }] }],
              },
            ],
          };
    });
    await expect(
      findAdvisories(
        [{ name: 'a', version: '1.0.0', from: ['frodo-cli'] }],
        impl
      )
    ).resolves.toEqual([
      expect.objectContaining({
        id: 'G-1',
        fixed: ['1.0.1'],
        from: ['frodo-cli'],
      }),
    ]);
  });

  it('an answer that skips a query is an error, not "no advisory"', async () => {
    const { impl } = fakeFetch(() => ({ results: [] }));
    await expect(
      findAdvisories([{ name: 'a', version: '1.0.0' }], impl)
    ).rejects.toThrow('did not answer every query');
  });
});

describe('the issue', () => {
  const one = finding('GHSA-1');
  const two = finding('GHSA-2');
  const issue = (findings, state = 'open') => ({
    number: 7,
    state,
    body: renderBody(findings),
  });

  it('cannot be made to mention anybody or to hold markup', () => {
    expect(cell('@someone `x` | <img>\n# y')).toBe('`@someone x <img> # y`');
  });

  it('links to the release notes of nodejs.org and to no other address of the file', () => {
    const notes = 'https://nodejs.org/en/blog/release/v26.9.0';
    expect(renderBody([finding('node-1', { url: notes })])).toContain(
      `[node-1](${notes})`
    );
    for (const url of [
      'https://example.com) @octocat **bold** [x](y',
      `${notes}) @octocat`,
      `${notes}\n@octocat`,
      'http://nodejs.org/en/blog/release/v26.9.0',
      'javascript:alert(1)',
      '',
      null,
      [notes],
    ]) {
      const findings = [finding('node-1', { url })];
      const written = [
        renderBody(findings),
        ...plan(issue([one]), findings).map((o) => o.body ?? ''),
      ].join('\n');
      expect(written).toContain('`node-1`');
      expect(written).not.toContain('@octocat');
      expect(written).not.toContain('[node-1](');
    }
  });

  it('is made for findings, left alone while they stay and closed when they are gone', () => {
    expect(plan(null, [])).toEqual([]);
    expect(plan(null, [one]).map((o) => o.op)).toEqual(['create']);
    expect(plan(issue([one]), [one])).toEqual([]);
    const gone = plan(issue([one]), []);
    expect(gone.map((o) => o.op)).toEqual(['update', 'comment']);
    expect(gone[0].state).toBe('closed');
    expect(listedKeys(gone[0].body)).toEqual([]);
  });

  it('stays closed after a person closed it, until something new appears', () => {
    expect(plan(issue([one], 'closed'), [one])).toEqual([]);
    const reopened = plan(issue([one], 'closed'), [one, two]);
    expect(reopened[0]).toMatchObject({ op: 'update', state: 'open' });
    expect(reopened[1].body).toContain('GHSA-2');
  });

  it('stays closed also when a person edited its body in the browser', () => {
    const edited = issue([one], 'closed');
    edited.body = edited.body.replaceAll('\n', '\r\n');
    expect(listedKeys(edited.body)).toEqual(['GHSA-1 a@1.0.0']);
    expect(plan(edited, [one])).toEqual([]);
  });

  it('is found by its first line among the issues of the workflow token', async () => {
    const body = renderBody([one]);
    const { impl, calls } = fakeFetch(() => [
      { number: 8, state: 'open', body, pull_request: {} },
      { number: 7, state: 'closed', body },
      { number: 3, state: 'open', body },
    ]);
    const api = issues('owner/repo', 'token', impl);
    expect((await api.find()).number).toBe(3);
    await api.apply({ op: 'update', number: 3, state: 'closed' });
    expect(calls[1]).toEqual({
      url: 'https://api.github.com/repos/owner/repo/issues/3',
      method: 'PATCH',
      body: { state: 'closed' },
    });
  });

  it('is not touched after a check that looked at nothing', () => {
    const file = path.join(makeTemp(), 'findings.json');
    write(file, JSON.stringify({ packages: 0, findings: [] }));
    expect(() => readResult(file)).toThrow('not the result of a check');
  });
});
