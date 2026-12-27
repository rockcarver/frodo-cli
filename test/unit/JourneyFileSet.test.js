import { describe, expect, test } from '@jest/globals';
import {
  journeyFoldersOf,
  journeysOfPaths,
  nameOfJourney,
} from '../../src/ops/JourneyFileSet.ts';

/**
 * `src/ops/JourneyFileSet.ts`: which journey a path of the file set of a journeys pull belongs to. The journey is found by its
 * tree file, the one file that ends with `journeys/<name>/<name>.json`, and never by "the last `/journeys/`" of a path: a
 * realm, a journey and the folder of the nodes of a journey can all be named `journeys` or `nodes`, and a realm is a path of
 * names for a sub-realm. Pure: strings in, strings out.
 */

const tree = (realm, name) => `realms/${realm}/journeys/${name}/${name}.json`;
const node = (realm, name, file) =>
  `realms/${realm}/journeys/${name}/nodes/${file}`;
const named = (paths, path) => journeysOfPaths(paths)(path);

describe('journeyFoldersOf', () => {
  test('a tree file is the journey: the folder, the realm folder and the name', () => {
    expect(journeyFoldersOf([tree('alpha', 'Login')])).toEqual([
      {
        folder: 'realms/alpha/journeys/Login',
        treeFile: 'realms/alpha/journeys/Login/Login.json',
        realmFolder: 'alpha',
        name: 'Login',
      },
    ]);
  });

  test('a realm folder that is a path of names is the whole path between realms and journeys', () => {
    const [journey] = journeyFoldersOf([tree('parent/child', 'Login')]);
    expect(journey.realmFolder).toBe('parent/child');
    expect(journey.folder).toBe('realms/parent/child/journeys/Login');
    expect(nameOfJourney(journey)).toBe('parent/child/Login');
  });

  test.each([
    ['a journey named journeys', 'alpha', 'journeys'],
    ['a journey named nodes', 'alpha', 'nodes'],
    ['a realm named journeys', 'journeys', 'Login'],
    ['a sub-realm named journeys', 'alpha/journeys', 'Login'],
    ['a journey named __proto__', 'alpha', '__proto__'],
    ['a journey named constructor', 'alpha', 'constructor'],
    ['a journey named toString', 'alpha', 'toString'],
    ['a journey named hasOwnProperty', 'alpha', 'hasOwnProperty'],
  ])('%s is found by its tree file', (_what, realm, name) => {
    const found = journeyFoldersOf([tree(realm, name)]);
    expect(found).toHaveLength(1);
    expect(found[0].realmFolder).toBe(realm);
    expect(found[0].name).toBe(name);
  });

  test('the files that are not the tree of a journey are not journeys: nodes, inner nodes, scripts and their texts', () => {
    expect(
      journeyFoldersOf([
        node('alpha', 'Login', 'Username - 1.json'),
        node('alpha', 'Login', 'Page - 2/Inner - 3.json'),
        'realms/alpha/scripts/scripts-config/abc.json',
        'realms/alpha/scripts/scripts-content/AUTHENTICATION_TREE_DECISION_NODE/Script.js',
        'realms/alpha/journeys/Login.json',
        'other/alpha/journeys/Login/Login.json',
        'realms/journeys/Login/Login.json',
      ])
    ).toEqual([]);
  });

  test('a file named after another journey than its folder is no tree file', () => {
    expect(
      journeyFoldersOf(['realms/alpha/journeys/Login/Other.json'])
    ).toEqual([]);
  });

  test('a node whose id is nodes, in a journey named journeys, is a node of that journey and not the tree of a journey', () => {
    const paths = [
      tree('alpha', 'journeys'),
      'realms/alpha/journeys/journeys/nodes/nodes.json',
    ];
    const found = journeyFoldersOf(paths);
    expect(found.map(nameOfJourney)).toEqual(['alpha/journeys']);
    expect(named(paths, paths[1])).toBe('alpha/journeys');
  });

  test('one folder is one journey, however often its tree file is listed, and anything that is no text is left out', () => {
    expect(
      journeyFoldersOf([tree('alpha', 'A'), tree('alpha', 'A'), 42, null])
    ).toHaveLength(1);
  });

  test('the order of the paths is the order of the journeys', () => {
    expect(
      journeyFoldersOf([tree('bravo', 'B'), tree('alpha', 'A')]).map(
        nameOfJourney
      )
    ).toEqual(['bravo/B', 'alpha/A']);
  });
});

describe('journeysOfPaths', () => {
  const paths = [
    tree('alpha', 'Login'),
    node('alpha', 'Login', 'Username - 1.json'),
    node('alpha', 'Login', 'Page - 2/Inner - 3.json'),
    tree('parent/child', 'Reg'),
    node('parent/child', 'Reg', 'Node - 4.json'),
    'realms/alpha/scripts/scripts-config/abc.json',
  ];

  test('each path below the folder of a journey belongs to that journey, named realm folder and name', () => {
    expect(named(paths, tree('alpha', 'Login'))).toBe('alpha/Login');
    expect(named(paths, node('alpha', 'Login', 'Username - 1.json'))).toBe(
      'alpha/Login'
    );
    expect(named(paths, node('alpha', 'Login', 'Page - 2/Inner - 3.json'))).toBe(
      'alpha/Login'
    );
    expect(named(paths, node('parent/child', 'Reg', 'Node - 4.json'))).toBe(
      'parent/child/Reg'
    );
  });

  test('a folder that a clean owns below a journey belongs to it, and the folder of the journey itself too', () => {
    expect(named(paths, 'realms/alpha/journeys/Login/nodes')).toBe(
      'alpha/Login'
    );
    expect(named(paths, 'realms/alpha/journeys/Login')).toBe('alpha/Login');
  });

  test('a path that no journey starts belongs to none: scripts, the journeys folder of a realm, a path of another realm', () => {
    expect(named(paths, 'realms/alpha/scripts/scripts-config/abc.json')).toBe(
      undefined
    );
    expect(named(paths, 'realms/alpha/journeys')).toBeUndefined();
    expect(named(paths, 'realms/alpha')).toBeUndefined();
    expect(named(paths, 'realms/bravo/journeys/Login/x.json')).toBeUndefined();
    // a folder that only starts with the same letters is not a folder of the journey
    expect(named(paths, 'realms/alpha/journeys/LoginTwo/x.json')).toBe(
      undefined
    );
  });

  test('a journey whose folder is inside the folder of another is its own journey: the longest folder wins', () => {
    // realm `alpha` has a journey `journeys`; the realm `alpha/journeys` has a journey `Login`
    const set = [
      tree('alpha', 'journeys'),
      tree('alpha/journeys', 'Login'),
      node('alpha/journeys', 'Login', 'N - 1.json'),
      'realms/alpha/journeys/journeys/nodes/M - 2.json',
    ];
    expect(named(set, node('alpha/journeys', 'Login', 'N - 1.json'))).toBe(
      'alpha/journeys/Login'
    );
    expect(named(set, 'realms/alpha/journeys/journeys/nodes/M - 2.json')).toBe(
      'alpha/journeys'
    );
  });

  test('a journey named after an Object member is an ordinary journey: a path never finds a name that is only in the prototype', () => {
    const set = [tree('alpha', 'Login')];
    expect(named(set, 'realms/alpha/journeys/__proto__/x.json')).toBeUndefined();
    expect(named(set, 'realms/alpha/journeys/constructor')).toBeUndefined();
    const hostile = [tree('alpha', '__proto__'), tree('alpha', 'toString')];
    expect(named(hostile, `${hostile[0]}`)).toBe('alpha/__proto__');
    expect(
      named(hostile, 'realms/alpha/journeys/toString/nodes/n.json')
    ).toBe('alpha/toString');
  });

  test('a value that is no text belongs to none', () => {
    const of = journeysOfPaths(paths);
    expect(of(undefined)).toBeUndefined();
    expect(of(7)).toBeUndefined();
    expect(of({})).toBeUndefined();
  });
});
