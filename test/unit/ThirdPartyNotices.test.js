import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from '@jest/globals';
import {
  describePackage,
  entriesOfBuild,
  nodeNotice,
  noticeTexts,
  render,
} from '../../tools/third-party-notices.mjs';

/**
 * tools/third-party-notices.mjs writes the licence notices of the code that is
 * in the npm package and in the binaries; the release jobs of
 * .github/workflows/pipeline.yml publish them. This test runs its parts on a
 * made up build and pins where the workflow writes and packs the file.
 */

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const made = [];
const makeTemp = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notices-'));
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

describe('the notices of a package', () => {
  it('are its licence and notice files, not code that is named like one', () => {
    const dir = makeTemp();
    write(path.join(dir, 'LICENSE'), 'the licence\r\n');
    write(path.join(dir, 'NOTICE'), 'the notice');
    write(path.join(dir, 'license.js'), 'module.exports = 1');
    write(path.join(dir, 'notes.txt'), 'not a notice');
    expect(noticeTexts(dir)).toEqual(['the licence', 'the notice']);
  });

  it('and what its package.json says, without the address of the author', () => {
    expect(
      describePackage({
        license: 'MIT',
        author: 'A Person <person@example.com>',
      })
    ).toEqual({ license: 'MIT', source: undefined, author: 'A Person' });
  });
});

describe('the notices file of the CLI', () => {
  it('holds the third party packages of the build, not our own library', () => {
    const root = makeTemp();
    write(
      path.join(root, 'dist/app.cjs.map'),
      JSON.stringify({
        sources: [
          '../node_modules/a/index.js',
          '../node_modules/@rockcarver/frodo-lib/dist/index.mjs',
        ],
      })
    );
    write(
      path.join(root, 'node_modules/a/package.json'),
      JSON.stringify({ license: 'MIT' })
    );
    write(path.join(root, 'node_modules/a/LICENSE'), 'Copyright A');
    expect(
      entriesOfBuild(root, 'dist', {
        packages: {
          'node_modules/a': { version: '1.0.0' },
          'node_modules/@rockcarver/frodo-lib': { version: '5.0.0-1' },
        },
      })
    ).toEqual([expect.objectContaining({ name: 'a', texts: ['Copyright A'] })]);
  });

  const entries = [
    { name: 'a', version: '1.0.0', license: 'MIT', texts: ['Copyright A'] },
  ];

  it('ends with the notices of the bundled library', () => {
    const text = render('cli 1.0.0', entries, {
      version: '5.0.0-1',
      notices: 'NOTICES OF THE LIBRARY\r\n',
    });
    expect(text).toContain('a 1.0.0\nLicence: MIT');
    expect(text.indexOf('NOTICES OF THE LIBRARY')).toBeGreaterThan(
      text.indexOf('Copyright A')
    );
    expect(text).toContain('Bundled by @rockcarver/frodo-lib 5.0.0-1');
  });

  it('says so when the installed library holds no notices', () => {
    expect(
      render('cli 1.0.0', entries, { version: '5.0.0-1', notices: null })
    ).toContain('holds no notices file');
  });

  it('of a binary names Node.js with its licence, or where it is', () => {
    const root = makeTemp();
    write(path.join(root, 'LICENSE'), 'Node.js is licensed');
    write(path.join(root, 'bin/node'), '');
    const beside = nodeNotice(path.join(root, 'bin/node'), '26.1.0', 'linux');
    expect(beside.found).toBe(true);
    expect(beside.text).toContain('Node.js 26.1.0');
    expect(beside.text).toContain('Node.js is licensed');
    expect(
      nodeNotice(path.join(root, 'node.exe'), '26.1.0', 'win32').found
    ).toBe(true);
    const missing = nodeNotice(
      path.join(root, 'x/bin/node'),
      '26.1.0',
      'linux'
    );
    expect(missing.found).toBe(false);
    expect(missing.text).toContain('blob/v26.1.0/LICENSE');
  });
});

describe('a run that cannot write the file', () => {
  /** Runs the script in a folder with no build, with an earlier file there. */
  function run(required) {
    const root = makeTemp();
    write(path.join(root, 'package.json'), '{"name":"x","version":"1.0.0"}');
    write(path.join(root, 'package-lock.json'), '{"packages":{}}');
    write(path.join(root, 'out.txt'), 'of an earlier run');
    const result = spawnSync(
      process.execPath,
      [path.join(ROOT, 'tools/third-party-notices.mjs'), '--out', 'out.txt'],
      {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, NOTICES_REQUIRED: required },
      }
    );
    return { ...result, left: fs.existsSync(path.join(root, 'out.txt')) };
  }

  it.each(['', 'false'])(
    'warns and passes outside a release (NOTICES_REQUIRED "%s")',
    (required) => {
      const result = run(required);
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('::warning::');
      expect(result.left).toBe(false);
    }
  );

  it('fails in a release', () => {
    const result = run('true');
    expect(result.status).toBe(1);
    expect(result.left).toBe(false);
  });
});

describe('the release workflow', () => {
  const workflow = fs.readFileSync(
    path.join(ROOT, '.github/workflows/pipeline.yml'),
    'utf8'
  );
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

  it('hands the notices of the npm package to the publish job, which needs them', () => {
    const build = job('build');
    expect(build).toContain(
      'run: node tools/third-party-notices.mjs --out THIRD-PARTY-NOTICES.txt'
    );
    expect(build).toMatch(/^ {12}THIRD-PARTY-NOTICES\.txt$/m);
    const release = job('npm-release');
    expect(release.indexOf('! -s THIRD-PARTY-NOTICES.txt')).toBeGreaterThan(0);
    expect(release.indexOf('! -s THIRD-PARTY-NOTICES.txt')).toBeLessThan(
      release.indexOf('- name: Publish package')
    );
  });

  it('gives the binary jobs the generator in the artifact', () => {
    for (const file of [
      'tools/third-party-notices.mjs',
      'tools/shipped-dependencies.mjs',
    ]) {
      expect(job('build')).toMatch(new RegExp(`^ {12}${file}$`, 'm'));
    }
  });

  it.each([
    'linux-x64-binary-release',
    'linux-arm64-binary-release',
    'macos-intel-binary-release',
    'macos-arm64-binary-release',
    'windows-x64-binary-release',
  ])('writes the notices and packs them with the binary in %s', (id) => {
    const text = job(id);
    const written = text.indexOf(
      'node tools/third-party-notices.mjs --binary --out dist-sea/THIRD-PARTY-NOTICES.txt'
    );
    expect(written).toBeGreaterThan(0);
    expect(text).toContain(
      "NOTICES_REQUIRED: ${{ github.event_name == 'workflow_dispatch' && inputs.release-type != 'ci-only' }}"
    );
    expect(
      text
        .slice(written)
        .split('\n')
        .filter((l) =>
          /(zip|7z a) .*frodo-.*\.zip .*dist-sea\/THIRD-PARTY-NOTICES\.txt/.test(
            l
          )
        )
    ).toHaveLength(1);
  });
});
