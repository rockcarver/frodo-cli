import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from '@jest/globals';
import {
  assertSameRows,
  main,
  NO_ROW,
} from '../../tools/baseline/baseline-refresh.mjs';

const { deploymentMapReset } = await import(
  '../../src/ops/ConfigDeleteReset.ts'
);

/**
 * tools/baseline/baseline-refresh.mjs runs the tools of the folder over two reads of a new tenant and says where the
 * rows differ from the shipped ones. The trees are synthetic (test/unit/baseline-trees/fresh) and hold no value of a
 * tenant.
 */
const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const FIXTURE = path.join(ROOT, 'test/unit/baseline-trees/fresh');
const ELEVEN = deploymentMapReset.cloud
  .filter((entry) => entry.source === 'row')
  .map((entry) => `${entry.type}.json`)
  .sort();

const temps = [];
function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baseline-refresh-'));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  while (temps.length) fs.rmSync(temps.pop(), { recursive: true, force: true });
});

function denyFile(text = 'zz-private-name\n') {
  const file = path.join(tmp(), 'deny.txt');
  fs.writeFileSync(file, text);
  return file;
}

/** A copy of the fixture tree that a test may change. */
function copyFixture(changes = {}) {
  const tree = path.join(tmp(), 'tree');
  fs.cpSync(FIXTURE, tree, { recursive: true });
  for (const [relative, change] of Object.entries(changes)) {
    const file = path.join(tree, relative);
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    change(value);
    fs.writeFileSync(file, JSON.stringify(value));
  }
  return tree;
}

/** One run; the arguments that are not given are the ones of a good run over the fixture. */
function refresh({
  take1 = FIXTURE,
  take2 = FIXTURE,
  deny = denyFile(),
  date = '2026-12-17',
  shipped,
  out = path.join(tmp(), 'out'),
} = {}) {
  const lines = [];
  const code = main(
    [
      '--take1',
      take1,
      '--take2',
      take2,
      '--deny',
      deny,
      '--harvested-on',
      date,
      '--out',
      out,
      ...(shipped ? ['--shipped', shipped] : []),
    ],
    { out: (line) => lines.push(line), err: (line) => lines.push(line) }
  );
  return { code, text: lines.join('\n'), out };
}

const readJson = (dir, ...relative) =>
  JSON.parse(fs.readFileSync(path.join(dir, ...relative), 'utf8'));

const CORS = 'f-t1-b1/global/idm/servletfilter/cors.idm.json';
const KBA = 'f-t1-b1/global/idm/selfservice.kba.idm.json';

describe('the types without a row', () => {
  it('are the types of the table of the reset whose source is not a row', () => {
    expect(NO_ROW).toEqual(
      deploymentMapReset.cloud
        .filter((entry) => entry.source !== 'row')
        .map((entry) => entry.type)
        .sort()
    );
  });
});

describe('the run with the takes swapped', () => {
  const folder = (files) => {
    const dir = tmp();
    for (const [name, text] of Object.entries(files)) {
      fs.writeFileSync(path.join(dir, name), text);
    }
    return dir;
  };

  it('passes for the same files with the same bytes', () => {
    const files = { 'kba.json': '{}\n' };
    expect(() => assertSameRows(folder(files), folder(files))).not.toThrow();
  });

  it.each([
    ['other bytes', { 'kba.json': '{ }\n' }],
    ['another name', { 'csp.json': '{}\n' }],
    ['a file more', { 'kba.json': '{}\n', 'csp.json': '{}\n' }],
  ])('stops with exit code 4 for %s', (_, second) => {
    expect(() =>
      assertSameRows(folder({ 'kba.json': '{}\n' }), folder(second))
    ).toThrow(expect.objectContaining({ exit: 4 }));
  });
});

describe('a refresh over two equal reads', () => {
  it('writes the 11 rows and the day of the read below candidate/, and nothing else to commit', () => {
    const result = refresh();
    expect(result.code).toBe(0);
    expect(
      fs.readdirSync(path.join(result.out, 'candidate')).sort()
    ).toEqual(['manifest.json', 'settings']);
    expect(
      fs.readdirSync(path.join(result.out, 'candidate/settings')).sort()
    ).toEqual(ELEVEN);
    expect(readJson(result.out, 'candidate', 'manifest.json')).toEqual({
      harvestedOn: '2026-12-17',
    });
    expect(result.text).toContain('nothing was written to src/');
    // every row differs from the shipped ones, which are of a real read, and only their number is said
    expect(result.text).toContain('0 the same, 11 differ, 0 new, 0 missing');
    expect(result.text).not.toContain('sample');
  });

  it('counts the rows that are the same, new, gone and changed against the folder it is told', () => {
    const first = refresh();
    const shipped = path.join(first.out, 'candidate');
    expect(refresh({ shipped }).text).toContain(
      '11 the same, 0 differ, 0 new, 0 missing'
    );

    const changed = path.join(tmp(), 'shipped');
    fs.cpSync(shipped, changed, { recursive: true });
    const kba = path.join(changed, 'settings/kba.json');
    const row = readJson(changed, 'settings', 'kba.json');
    row.default.zzOnlyInShipped = 1;
    fs.writeFileSync(kba, JSON.stringify(row));
    fs.rmSync(path.join(changed, 'settings/csp.json'));
    fs.writeFileSync(
      path.join(changed, 'settings/zz-gone.json'),
      JSON.stringify(row)
    );
    const result = refresh({ shipped: changed });
    expect(result.code).toBe(0);
    expect(result.text).toContain('refresh: kba.json: 1 key path(s) differ');
    expect(result.text).toContain('refresh: csp.json: new');
    expect(result.text).toContain(
      'refresh: zz-gone.json: missing from the new read'
    );
    expect(result.text).toContain('9 the same, 1 differ, 1 new, 1 missing');
  });

  it('leaves the CORS filter out, whose default its step holds', () => {
    const result = refresh({
      take1: copyFixture({
        [CORS]: (v) => (v.idm['servletfilter/cors'].zz = 1),
      }),
      take2: copyFixture({
        [CORS]: (v) => (v.idm['servletfilter/cors'].zz = 1),
      }),
    });
    expect(result.code).toBe(0);
    expect(
      fs.existsSync(path.join(result.out, 'candidate/settings/cors.json'))
    ).toBe(false);
  });
});

describe('a refresh that stops', () => {
  const candidate = (result) => path.join(result.out, 'candidate');

  it('stops with exit code 4 when the takes differ, and makes no candidate', () => {
    const result = refresh({
      take2: copyFixture({
        [KBA]: (v) => (v.idm['selfservice.kba'].zzOnlyInTake2 = 1),
      }),
    });
    expect(result.code).toBe(4);
    expect(result.text).toContain('UNSTABLE kba zzOnlyInTake2');
    expect(fs.existsSync(candidate(result))).toBe(false);
  });

  it('stops with exit code 3 at a string of the denylist, and makes no candidate', () => {
    const result = refresh({ deny: denyFile('favorite\n') });
    expect(result.code).toBe(3);
    expect(result.text).toContain('FINDING DENY');
    expect(result.text).not.toContain('favorite color');
    expect(fs.existsSync(candidate(result))).toBe(false);
  });

  it('stops with exit code 3 at a row that holds the name of a file', () => {
    const change = {
      [KBA]: (v) => (v.idm['selfservice.kba'].script = 'file://sample.js'),
    };
    const result = refresh({
      take1: copyFixture(change),
      take2: copyFixture(change),
    });
    expect(result.code).toBe(3);
    expect(result.text).toContain('FILE-REFERENCE settings/kba.json');
    expect(
      fs.existsSync(path.join(candidate(result), 'manifest.json'))
    ).toBe(false);
  });

  it.each(['2026-13-01', '17.12.2026', '2126-12-17', ''])(
    'refuses the day %p before it reads a tree',
    (date) => {
      const result = refresh({ date });
      expect(result.code).toBe(2);
      expect(fs.existsSync(result.out)).toBe(false);
    }
  );

  it('refuses an output folder below src/ and writes nothing there', () => {
    const out = path.join(ROOT, 'src', `zz-refresh-${process.pid}`);
    const result = refresh({ out });
    expect(result.code).toBe(2);
    expect(result.text).toContain('OUT-OVERLAPS-IN');
    expect(fs.existsSync(out)).toBe(false);
  });
});
