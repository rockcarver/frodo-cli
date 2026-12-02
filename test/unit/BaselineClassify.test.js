import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { afterEach, describe, expect, it } from '@jest/globals';
import {
  CLASSES,
  classify,
  groupEntries,
  main,
} from '../../tools/baseline/baseline-classify.mjs';

/**
 * tools/baseline/baseline-classify.mjs sorts the objects of a fresh tenant
 * into platform defaults and the customer's, from the lists that
 * baseline-extract read from two takes of the fresh tenant and one take of a
 * development tenant. The "trees" here are toys: a lists.json each, with
 * invented ids and names.
 */

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const TOOL = path.join(ROOT, 'tools/baseline/baseline-classify.mjs');

const temps = [];
function tmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'baseline-classify-'));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  while (temps.length) fs.rmSync(temps.pop(), { recursive: true, force: true });
});

const e = (id, name) => (name === undefined ? { id } : { id, name });

/** The three toy trees: scripts of the realm alpha and bravo, themes by name, a global list. */
function toy() {
  return {
    take1: {
      script: {
        global: [],
        realm: {
          alpha: [
            e('s-both', 'Both'),
            e('s-fresh', 'Fresh'),
            e('s-lost', 'Lost'),
            e('s-made', 'Made'),
          ],
          bravo: [e('s-both', 'Both'), e('s-fresh', 'Fresh')],
        },
      },
      theme: {
        global: [],
        realm: {
          alpha: [e('id-fresh-1', 'Starter'), e('id-fresh-2', 'Fresh Theme')],
          bravo: [e('id-fresh-3', 'Starter')],
        },
      },
      internalRole: { global: [e('r-1'), e('r-2')], realm: {} },
    },
    take2: {
      script: {
        global: [],
        realm: {
          alpha: [
            e('s-both', 'Both'),
            e('s-fresh', 'Fresh'),
            e('s-made', 'Made'),
          ],
          bravo: [e('s-both', 'Both'), e('s-fresh', 'Fresh')],
        },
      },
      theme: {
        global: [],
        realm: {
          alpha: [e('id-fresh-1', 'Starter'), e('id-fresh-2', 'Fresh Theme')],
          bravo: [e('id-fresh-3', 'Starter')],
        },
      },
      internalRole: { global: [e('r-1'), e('r-2')], realm: {} },
    },
    dev: {
      script: {
        global: [],
        realm: {
          alpha: [e('s-both', 'Both'), e('s-theirs', 'Theirs')],
          bravo: [e('s-both', 'Both')],
        },
      },
      theme: {
        global: [],
        realm: {
          alpha: [e('id-dev-9', 'Starter'), e('id-dev-8', 'Theirs')],
          bravo: [e('id-dev-7', 'Starter')],
        },
      },
      internalRole: { global: [e('r-1'), e('r-9')], realm: {} },
    },
  };
}

const find = (result, type, scope, key) =>
  result.entries.find(
    (x) => x.type === type && x.scope === scope && x.key === key
  );

describe('the five classes on a three-tree toy', () => {
  const setup = [{ type: 'script', key: 's-made' }];
  const result = classify({ ...toy(), setup, realms: ['alpha', 'bravo'] });

  it('puts an object that is in both takes of the fresh tenant and on the development tenant in FRESH-STABLE and FRESH-AND-DEV', () => {
    expect(find(result, 'script', 'realm:alpha', 's-both').classes).toEqual([
      'FRESH-STABLE',
      'FRESH-AND-DEV',
    ]);
    expect(find(result, 'internalRole', 'global', 'r-1').classes).toEqual([
      'FRESH-STABLE',
      'FRESH-AND-DEV',
    ]);
  });

  it('puts an object that only the fresh tenant has in FRESH-STABLE and FRESH-ONLY', () => {
    expect(find(result, 'script', 'realm:alpha', 's-fresh').classes).toEqual([
      'FRESH-STABLE',
      'FRESH-ONLY',
    ]);
    expect(find(result, 'internalRole', 'global', 'r-2').classes).toEqual([
      'FRESH-STABLE',
      'FRESH-ONLY',
    ]);
  });

  it('puts an object that the development tenant alone has in DEV-ONLY', () => {
    expect(find(result, 'script', 'realm:alpha', 's-theirs').classes).toEqual([
      'DEV-ONLY',
    ]);
    expect(find(result, 'internalRole', 'global', 'r-9').classes).toEqual([
      'DEV-ONLY',
    ]);
  });

  it('puts an object that one take of the fresh tenant has and the other has not in FRESH-UNSTABLE', () => {
    expect(find(result, 'script', 'realm:alpha', 's-lost').classes).toEqual([
      'FRESH-UNSTABLE',
    ]);
  });

  it('puts an object that the setup made in SETUP-CREATED, and keeps it out of the baseline', () => {
    expect(find(result, 'script', 'realm:alpha', 's-made').classes).toEqual([
      'FRESH-STABLE',
      'SETUP-CREATED',
    ]);
    expect(result.baseline.script.realm).not.toContain('s-made');
    expect(result.baseline.script.realm).toEqual(['s-both', 's-fresh']);
    expect(result.baseline.internalRole.global).toEqual(['r-1', 'r-2']);
  });

  it('matches the setup by id or by name, and by type when it names one', () => {
    const byName = classify({
      ...toy(),
      setup: [{ key: 'Fresh' }],
      realms: ['alpha', 'bravo'],
    });
    expect(find(byName, 'script', 'realm:alpha', 's-fresh').classes).toContain(
      'SETUP-CREATED'
    );
    expect(find(byName, 'theme', 'realm:alpha', 'Fresh Theme').classes).toEqual(
      ['FRESH-STABLE', 'FRESH-ONLY']
    );
    const otherType = classify({
      ...toy(),
      setup: [{ type: 'internalRole', key: 's-made' }],
      realms: ['alpha', 'bravo'],
    });
    expect(find(otherType, 'script', 'realm:alpha', 's-made').classes).toEqual([
      'FRESH-STABLE',
      'FRESH-ONLY',
    ]);
  });

  it('lists the six classes', () => {
    expect(CLASSES).toEqual([
      'FRESH-STABLE',
      'FRESH-AND-DEV',
      'FRESH-ONLY',
      'SETUP-CREATED',
      'DEV-ONLY',
      'FRESH-UNSTABLE',
    ]);
  });
});

describe('an object that the setup made stays out of every list of the baseline', () => {
  const trees = () => ({
    take1: {
      internalRole: { global: [e('sa'), e('x1')], realm: {} },
      script: {
        global: [],
        realm: {
          alpha: [e('sa-realm'), e('s1')],
          bravo: [e('sa-realm'), e('s1')],
        },
      },
    },
    take2: {
      internalRole: { global: [e('sa'), e('x1')], realm: {} },
      script: {
        global: [],
        realm: {
          alpha: [e('sa-realm'), e('s1')],
          bravo: [e('sa-realm'), e('s1')],
        },
      },
    },
    dev: {
      internalRole: { global: [e('x1')], realm: {} },
      script: { global: [], realm: { alpha: [e('s1')], bravo: [e('s1')] } },
    },
  });

  it('in the global scope', () => {
    const result = classify({
      ...trees(),
      setup: [{ key: 'sa' }],
      realms: ['alpha', 'bravo'],
    });
    expect(find(result, 'internalRole', 'global', 'sa').classes).toEqual([
      'FRESH-STABLE',
      'SETUP-CREATED',
    ]);
    expect(result.baseline.internalRole.global).toEqual(['x1']);
    // without the setup list it is a baseline key like any other
    const without = classify({ ...trees(), realms: ['alpha', 'bravo'] });
    expect(without.baseline.internalRole.global).toEqual(['sa', 'x1']);
  });

  it('when it exists in every realm, and in the list of the keys of only some of them', () => {
    const result = classify({
      ...trees(),
      setup: [{ type: 'script', key: 'sa-realm' }],
      realms: ['alpha', 'bravo'],
    });
    expect(result.baseline.script.realm).toEqual(['s1']);
    expect(result.baseline.script.realmPartial).toEqual([]);
    expect(find(result, 'script', 'realm:bravo', 'sa-realm').classes).toEqual([
      'FRESH-STABLE',
      'SETUP-CREATED',
    ]);
    const without = classify({ ...trees(), realms: ['alpha', 'bravo'] });
    expect(without.baseline.script.realm).toEqual(['s1', 'sa-realm']);
  });
});

describe('ids differ and names are equal', () => {
  const result = classify({ ...toy(), realms: ['alpha', 'bravo'] });

  it('matches the objects by name and keys the whole type by name', () => {
    expect(result.keyKinds.theme).toBe('name');
    expect(result.keyKinds.script).toBe('id');
    const starter = find(result, 'theme', 'realm:alpha', 'Starter');
    expect(starter.classes).toEqual(['FRESH-STABLE', 'FRESH-AND-DEV']);
    expect(starter.ids).toEqual(['id-dev-9', 'id-fresh-1']);
    expect(starter.names).toEqual(['Starter']);
    expect(find(result, 'theme', 'realm:alpha', 'Fresh Theme').classes).toEqual(
      ['FRESH-STABLE', 'FRESH-ONLY']
    );
    expect(find(result, 'theme', 'realm:alpha', 'Theirs').classes).toEqual([
      'DEV-ONLY',
    ]);
  });

  it('puts the name, not an id, into the baseline of a type that is keyed by name', () => {
    expect(result.baseline.theme.key).toBe('name');
    expect(result.baseline.theme.realm).toEqual(['Starter']);
    expect(result.baseline.theme.realmPartial).toEqual(['Fresh Theme']);
  });

  it('keeps two objects apart when neither id nor name is shared', () => {
    const groups = groupEntries([[e('a', 'One')], [e('b', 'Two')], [e('c')]]);
    expect(groups).toHaveLength(3);
    const joined = groupEntries([
      [e('a', 'One')],
      [e('b', 'One')],
      [e('a', 'Other')],
    ]);
    expect(joined).toHaveLength(1);
    expect([...joined[0].ids].sort()).toEqual(['a', 'b']);
    expect([...joined[0].trees].sort()).toEqual([0, 1, 2]);
  });
});

describe('the baseline of a realm type', () => {
  it('holds the keys that are baseline in every realm, and names the ones that only some realm has', () => {
    const result = classify({ ...toy(), realms: ['alpha', 'bravo'] });
    expect(result.baseline.script.realm).toEqual(['s-both', 's-fresh']);
    expect(result.baseline.script.realmPartial).toEqual(['s-made']);
    const narrow = classify({ ...toy(), realms: ['alpha'] });
    expect(narrow.baseline.script.realm).toEqual([
      's-both',
      's-fresh',
      's-made',
    ]);
    const none = classify({ ...toy(), realms: ['alpha', 'bravo', 'charlie'] });
    expect(none.baseline.script.realm).toEqual([]);
    expect(none.baseline.script.realmPartial).toEqual([
      's-both',
      's-fresh',
      's-made',
    ]);
  });
});

/** Makes the three extract folders of a toy and runs the tool. */
function runTool(trees, { setup, extra = [] } = {}) {
  const work = tmp();
  const dirs = {};
  for (const name of ['take1', 'take2', 'dev']) {
    dirs[name] = path.join(work, name);
    fs.mkdirSync(dirs[name]);
    fs.writeFileSync(
      path.join(dirs[name], 'lists.json'),
      JSON.stringify({ schema: 1, types: trees[name] })
    );
  }
  const args = [
    '--take1',
    dirs.take1,
    '--take2',
    dirs.take2,
    '--dev',
    dirs.dev,
    '--out',
    path.join(work, 'out'),
  ];
  if (setup) {
    const file = path.join(work, 'setup.json');
    fs.writeFileSync(file, JSON.stringify(setup));
    args.push('--setup', file);
  }
  const out = [];
  const err = [];
  const code = main([...args, ...extra], {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  });
  return {
    code,
    out: out.join('\n'),
    err: err.join('\n'),
    dir: path.join(work, 'out'),
    work,
    args,
  };
}

describe('the files it writes', () => {
  const planted = () => {
    const trees = toy();
    for (const tree of Object.values(trees)) {
      tree.script.realm.alpha.push(e('planted-id-9f3', 'Planted Name Zed'));
      tree.script.realm.bravo.push(e('planted-id-9f3', 'Planted Name Zed'));
    }
    return trees;
  };

  it('writes classification.json with the names and counts.md without any name or id', () => {
    const result = runTool(planted(), {
      setup: [{ type: 'script', key: 's-made' }],
    });
    expect(result.code).toBe(0);
    const classification = JSON.parse(
      fs.readFileSync(path.join(result.dir, 'classification.json'), 'utf8')
    );
    expect(
      classification.entries.some((x) => x.names.includes('Planted Name Zed'))
    ).toBe(true);
    expect(classification.baseline.script.realm).toContain('planted-id-9f3');

    const counts = fs.readFileSync(path.join(result.dir, 'counts.md'), 'utf8');
    for (const secret of [
      'Planted Name Zed',
      'planted-id-9f3',
      'Starter',
      'Fresh Theme',
      's-both',
      'id-fresh-1',
      'r-1',
    ]) {
      expect(counts).not.toContain(secret);
      expect(result.out).not.toContain(secret);
    }
    expect(counts).toContain('| script | realm | id |');
    expect(counts).toContain('| theme | realm | name |');
    expect(counts).toContain('| internalRole | global | id |');
    // numbers only: script, realm scope, both realms summed
    const row = counts
      .split('\n')
      .find((l) => l.startsWith('| script | realm |'));
    expect(
      row
        .split('|')
        .slice(4, 10)
        .map((c) => Number(c.trim()))
    ).toEqual([
      // FRESH-STABLE, FRESH-AND-DEV, FRESH-ONLY, SETUP-CREATED, DEV-ONLY, FRESH-UNSTABLE
      7,
      4, 2, 1, 1, 1,
    ]);
    expect(result.out).toContain('classify: ');
  });

  it('writes the same bytes for the same input', () => {
    const a = runTool(toy());
    const b = runTool(toy());
    for (const file of ['classification.json', 'counts.md']) {
      expect(fs.readFileSync(path.join(a.dir, file), 'utf8')).toBe(
        fs.readFileSync(path.join(b.dir, file), 'utf8')
      );
    }
  });

  it('prints a type that is not one of the folders of a read as type-<n>, also when its name is plain', () => {
    const trees = toy();
    trees.take1.zzplantedtenanttype = { global: [e('x')], realm: {} };
    const result = runTool(trees);
    expect(result.code).toBe(0);
    const counts = fs.readFileSync(path.join(result.dir, 'counts.md'), 'utf8');
    expect(counts).not.toContain('zzplantedtenanttype');
    expect(counts).toMatch(/\| type-\d+ \| global \|/);
    // a type that the read writes is printed by its name
    expect(counts).toContain('| script | realm |');
    // classification.json, which is private, keeps the name
    const classification = fs.readFileSync(
      path.join(result.dir, 'classification.json'),
      'utf8'
    );
    expect(classification).toContain('zzplantedtenanttype');
  });

  it('prints a type name that is not a plain name as type-<n>', () => {
    const trees = toy();
    const odd = 'Planted Name Zed/with space';
    trees.take1[odd] = { global: [e('x')], realm: {} };
    const result = runTool(trees);
    expect(result.code).toBe(0);
    const counts = fs.readFileSync(path.join(result.dir, 'counts.md'), 'utf8');
    expect(counts).not.toContain('Planted Name Zed');
    expect(counts).toMatch(/\| type-\d+ \| global \|/);
  });
});

describe('what the tool reads and writes', () => {
  it('refuses a lists.json that names a type like a property of every object', () => {
    const trees = toy();
    const work = tmp();
    const dirs = {};
    for (const name of ['take1', 'take2', 'dev']) {
      dirs[name] = path.join(work, name);
      fs.mkdirSync(dirs[name]);
      const body = JSON.stringify({ schema: 1, types: trees[name] });
      fs.writeFileSync(
        path.join(dirs[name], 'lists.json'),
        name === 'take1'
          ? body.replace(
              '{"script"',
              '{"__proto__":{"global":[{"id":"x"}],"realm":{}},"script"'
            )
          : body
      );
    }
    const err = [];
    const code = main(
      [
        '--take1',
        dirs.take1,
        '--take2',
        dirs.take2,
        '--dev',
        dirs.dev,
        '--out',
        path.join(work, 'out'),
      ],
      { out: () => {}, err: (l) => err.push(l) }
    );
    expect(code).toBe(2);
    expect(err).toEqual(['baseline-classify: LISTS-SHAPE lists.json']);
  });

  it('exits 5 for a take that lists no object, and names the option', () => {
    const trees = toy();
    const emptyTake = (name) => ({ ...trees, [name]: {} });
    for (const [name, option] of [
      ['take1', '--take1'],
      ['take2', '--take2'],
      ['dev', '--dev'],
    ]) {
      const result = runTool(emptyTake(name));
      expect(result.code).toBe(5);
      expect(result.err).toBe(`baseline-classify: EMPTY-LISTS ${option}`);
      expect(fs.existsSync(result.dir)).toBe(false);
    }
    // a type without any entry is as empty
    const hollow = runTool({
      ...trees,
      take1: { script: { global: [], realm: {} } },
    });
    expect(hollow.code).toBe(5);
  });

  it('exits 2 on a bad command line, a missing lists.json and a bad setup file', () => {
    expect(main([], { out: () => {}, err: () => {} })).toBe(2);
    expect(main(['--bogus'], { out: () => {}, err: () => {} })).toBe(2);
    expect(main(['--help'], { out: () => {}, err: () => {} })).toBe(0);
    const good = runTool(toy());
    const again = main(
      [
        ...good.args.slice(0, -1),
        path.join(good.work, 'out2'),
        '--realms',
        'a b',
      ],
      { out: () => {}, err: () => {} }
    );
    expect(again).toBe(2);
    for (const setup of [
      { not: 'a list' },
      [{ key: 5 }],
      [{ type: 7, key: 'a' }],
      [''],
    ]) {
      expect(runTool(toy(), { setup }).code).toBe(2);
    }
    const work = tmp();
    fs.mkdirSync(path.join(work, 'a'));
    const missing = main(
      [
        '--take1',
        path.join(work, 'a'),
        '--take2',
        path.join(work, 'a'),
        '--dev',
        path.join(work, 'a'),
        '--out',
        path.join(work, 'o'),
      ],
      { out: () => {}, err: () => {} }
    );
    expect(missing).toBe(2);
    fs.writeFileSync(path.join(work, 'a/lists.json'), '[]');
    const shape = [];
    expect(
      main(
        [
          '--take1',
          path.join(work, 'a'),
          '--take2',
          path.join(work, 'a'),
          '--dev',
          path.join(work, 'a'),
          '--out',
          path.join(work, 'o2'),
        ],
        { out: () => {}, err: (l) => shape.push(l) }
      )
    ).toBe(2);
    expect(shape).toEqual(['baseline-classify: LISTS-SHAPE lists.json']);
  });

  it('refuses an output folder that holds something or lies inside an input, and writes only below --out', () => {
    const first = runTool(toy());
    const sameOut = main(first.args, { out: () => {}, err: () => {} });
    expect(sameOut).toBe(2);
    const inside = main(
      [...first.args.slice(0, -1), path.join(first.work, 'take1', 'out')],
      { out: () => {}, err: () => {} }
    );
    expect(inside).toBe(2);
    expect(fs.existsSync(path.join(first.work, 'take1', 'out'))).toBe(false);
    expect(fs.readdirSync(first.work).sort()).toEqual([
      'dev',
      'out',
      'take1',
      'take2',
    ]);
    expect(fs.readdirSync(first.dir).sort()).toEqual([
      'classification.json',
      'counts.md',
    ]);
  });

  it('exits with its code as a process', () => {
    const made = runTool(toy());
    const ok = spawnSync(
      process.execPath,
      [TOOL, ...made.args.slice(0, -1), path.join(made.work, 'again')],
      { encoding: 'utf8' }
    );
    expect(ok.status).toBe(0);
    expect(ok.stdout).toContain('classify: ');
    const bad = spawnSync(process.execPath, [TOOL, '--take1'], {
      encoding: 'utf8',
    });
    expect(bad.status).toBe(2);
  });
});
