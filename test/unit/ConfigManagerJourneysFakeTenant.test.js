import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * `config pull journeys`, `config push journeys` and the journeys step of `config pull all`, `config pull all-static` and `config push
 * all-static`, driven as the real CLI of this checkout against a fake tenant (the table runner is `test/utils/ConfigTypeTable.js`; read
 * its head for what a scenario may say and what the snapshot holds). A realm holds a list of journeys; a pull reads the list, each
 * journey and each node of it, and, unless `--no-deps` is given, the script of a scripted node; a push reads the files of the realm
 * and sends the scripts, the nodes and the tree of each journey.
 *
 * The bodies the fake tenant serves are the bodies of the exports that the repository already holds (the journeys and the scripts
 * of `test/e2e/exports/fr-config-manager/forgeops`, read here as they are, so that a change of the fixtures is a change of the row).
 * A row that needs another shape says how it was derived from one of them: a member left out, an id or a type changed, a value
 * added. Two bodies come from a recording of the library (a device match node that uses its script and one that does not).
 * Where the bodies are not what a tenant answers: the trees `ConfigManagerPushInnerTest` and `ConfigManagerPushTest` are the files
 * of the repository's own push test, not a recorded answer (a recorded answer differs from them in `_rev`, `identityResource`,
 * `nodes` and `transactionalOnly`, members that the commands do not read: they read `_id`, `_type`, `nodes`, `entryNodeId`, `script`
 * and `useScript`); the five designer nodes of the journey `Test`, which no row uses, have no recording; the journeys of
 * `exportedJourney` come from the export format, which leaves `_rev` out, so they get a `_rev` made from their id. One script of
 * the realm `alpha` is marked as a default script (`default: true`, as the scripts that a tenant brings with it are) in the rows
 * that say so: the fixtures hold no default script that a node can use.
 *
 * Whether the requests of a row are in the order in which they arrived or sorted is the row's: a push sends its requests one after
 * the other, in the order of the folders (which the file system lists in the same order everywhere), so its rows hold them as they
 * arrived; a pull reads the nodes of a journey together, so its rows hold them sorted, and the scripts it reads one after the other
 * are listed once more in their order.
 *
 * The scenarios were first recorded on the code that existed before `config pull journeys` and `config push journeys` used the file-set
 * functions of the library (the base commit of the pull request that added this file), with the library 5.0.0-78. The commit that
 * moved them regenerated the snapshot with the library 5.0.0-81 and says in its message why each group of rows changed; the
 * difference between the snapshot of that commit and the one before it is the differential of the move.
 */

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const clone = (value) => structuredClone(value);

// ---------------------------------------------------------------------------------------------------------------------------
// the world: what a tenant holds, built from the exports of the repository
// ---------------------------------------------------------------------------------------------------------------------------
const FIXTURE_REALMS = fileURLToPath(
  new URL('../e2e/exports/fr-config-manager/forgeops/realms', import.meta.url)
);
const byName = (a, b) => a.name.localeCompare(b.name);

/** A journey of the fixtures: its tree and its nodes, the inner nodes of a page node among them. */
function fixtureJourney(realm, name) {
  const folder = path.join(FIXTURE_REALMS, realm, 'journeys', name);
  const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
  const nodes = [];
  const inner = [];
  const nodesFolder = path.join(folder, 'nodes');
  for (const entry of fs
    .readdirSync(nodesFolder, { withFileTypes: true })
    .sort(byName)) {
    if (entry.isFile()) nodes.push(read(path.join(nodesFolder, entry.name)));
    else {
      for (const file of fs
        .readdirSync(path.join(nodesFolder, entry.name), {
          withFileTypes: true,
        })
        .sort(byName)) {
        inner.push(read(path.join(nodesFolder, entry.name, file.name)));
      }
    }
  }
  return {
    tree: read(path.join(folder, `${name}.json`)),
    nodes: [...nodes, ...inner],
  };
}

/** The scripts of a realm of the fixtures as the fake tenant stores them (`text` is the plain text). */
function fixtureScripts(realm) {
  const base = path.join(FIXTURE_REALMS, realm, 'scripts');
  return fs
    .readdirSync(path.join(base, 'scripts-config'))
    .sort()
    .map((file) => {
      const config = JSON.parse(
        fs.readFileSync(path.join(base, 'scripts-config', file), 'utf8')
      );
      return {
        ...config,
        text: fs.readFileSync(path.join(base, config.script.file), 'utf8'),
        script: undefined,
      };
    });
}

/** The files of a realm of the fixtures that a pull writes, below `realms/<as>/`, whose path starts with one of the prefixes. */
function fixtureFiles(realm, prefixes, as = realm) {
  const files = {};
  const walk = (folder, relative) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const next = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) walk(path.join(folder, entry.name), next);
      else if (prefixes.some((prefix) => next.startsWith(prefix))) {
        files[`realms/${as}/${next}`] = fs.readFileSync(
          path.join(folder, entry.name),
          'utf8'
        );
      }
    }
  };
  walk(path.join(FIXTURE_REALMS, realm), '');
  return files;
}

const journeyOf = (realm, name) => fixtureJourney(realm, name);

/** A revision as a tenant writes it, a whole number as a text, made from the id of the object so that it never changes. */
const revOf = (id) =>
  String(createHash('sha1').update(String(id)).digest().readInt32BE(0));
const withRev = (object) => ({
  _id: object._id,
  _rev: revOf(object._id),
  ...object,
});

/**
 * A journey of the exports in the format of `journey export` (`all-separate`), as the tree and the nodes that a tenant holds (the
 * export format leaves `_rev` out: every object gets one that is made from its id).
 */
function exportedJourney(name) {
  const file = fileURLToPath(
    new URL(
      `../e2e/exports/all-separate/cloud-full-import/realm/root-alpha/journey/${name}.journey.json`,
      import.meta.url
    )
  );
  const [exported] = Object.values(
    JSON.parse(fs.readFileSync(file, 'utf8')).trees
  );
  return {
    tree: withRev(exported.tree),
    nodes: [
      ...Object.values(exported.nodes),
      ...Object.values(exported.innerNodes),
    ].map(withRev),
  };
}

/** What a realm of the tenant holds: the journeys (a tree and its nodes each) and the scripts. */
const realmOf = (journeys = [], scripts = []) => ({
  trees: journeys.map(({ tree }) => tree),
  nodes: journeys.flatMap(({ nodes }) => nodes),
  scripts,
});

/** The node of a journey whose id or type matches. */
const nodeOf = (journey, match) =>
  journey.nodes.find((node) => node._id === match || node._type._id === match);

/** A copy of a journey with another id, and with the tree entries of the nodes it keeps. */
function renamed(journey, id, edit = () => {}) {
  const copy = clone(journey);
  copy.tree._id = id;
  edit(copy);
  return copy;
}

const alphaNames = [
  'ConfigManagerPushInnerTest',
  'ConfigManagerPushTest',
  'ProgressiveProfile',
  'Registration',
];
const alphaJourneys = () => alphaNames.map((name) => journeyOf('alpha', name));
const alphaScripts = () => fixtureScripts('alpha');
const bravoJourneys = () => [
  journeyOf('root', 'ldapService'),
  journeyOf('root', 'amsterService'),
];

/** The default tenant: a realm alpha with four journeys and five scripts, a realm bravo with two journeys. */
const defaultWorld = () => ({
  alpha: realmOf(alphaJourneys(), alphaScripts()),
  bravo: realmOf(bravoJourneys()),
});

/** The root realm of a ForgeOps or Classic tenant. */
const rootRealm = () =>
  realmOf([journeyOf('root', 'Login'), journeyOf('root', 'ForgottenUsername')]);

/** The tenant of a deployment that has a root realm. */
const withRoot = (world = defaultWorld()) => ({ '/': rootRealm(), ...world });

// derived bodies ------------------------------------------------------------------------------------------------------------
// a device match node that uses its script and one that does not, as the library's recording holds them
const deviceMatch = (id, script, useScript) => ({
  _id: id,
  _outcomes: [
    { displayName: 'True', id: 'true' },
    { displayName: 'False', id: 'false' },
    { displayName: 'Unknown Device', id: 'unknownDevice' },
  ],
  _type: { _id: 'DeviceMatchNode', collection: true, name: 'Device Match' },
  acceptableVariance: 0,
  expiration: 30,
  script,
  useScript,
});

/**
 * ProgressiveProfile with a node added to its tree and to the tenant: the node is a copy of a node of the fixtures with the
 * changes the row names, the tree gets an entry for it that is a copy of the entry of the node it copies.
 */
function withNode(journey, base, id, change) {
  const copy = clone(journey);
  const original = copy.nodes.find((node) => node._id === base);
  const added = { ...clone(original), _id: id, ...change };
  copy.nodes.push(added);
  copy.tree.nodes[id] = {
    ...clone(copy.tree.nodes[base]),
    displayName: `Added ${id}`,
  };
  return copy;
}

const PUSH_INNER = journeyOf('alpha', 'ConfigManagerPushInnerTest');
const PUSH_TEST = journeyOf('alpha', 'ConfigManagerPushTest');
const PROFILE = journeyOf('alpha', 'ProgressiveProfile');
const REGISTRATION = journeyOf('alpha', 'Registration');
const SCRIPTED_NODE_ID = nodeOf(PUSH_INNER, 'ScriptedDecisionNode')._id;
const PAGE_NODE = nodeOf(PROFILE, 'PageNode');
const DEBUG_SCRIPT = '9b75654f-2553-4627-9938-b14a5f62ce81';
const GROOVY_SCRIPT = 'bd027bdf-002d-42e2-a549-d5fdb0d6605a';
const NEXT_GEN_SCRIPT = '3d27b6d3-0f41-410a-9975-2e9df43d885e';
/** The scripts of the realm `alpha` with one of them a default script, as a tenant brings default scripts with it. */
const defaultScript = (script) => ({ ...script, default: true });
const alphaScriptsWithDefault = (id = DEBUG_SCRIPT) =>
  alphaScripts().map((script) =>
    script._id === id ? defaultScript(script) : script
  );

const SCENARIOS = [];
// the requests of a pull are sorted, because it reads the nodes of a journey together, and the scripts that it reads one after the
// other are listed in their order; the requests of a push are in the order in which they arrived, because it sends them one after
// the other (the folders are read in the order of their names): a row may say otherwise
const add = (...scenarios) =>
  SCENARIOS.push(
    ...scenarios.map((scenario) =>
      scenario.args[0] === 'pull'
        ? { unordered: true, inOrder: '^GET .*/scripts/', ...scenario }
        : { unordered: false, ...scenario }
    )
  );

// the tenants of the rows -------------------------------------------------------------------------------------------------
const AMSTER = () => journeyOf('root', 'amsterService');
const LDAP = () => journeyOf('root', 'ldapService');
/** The tenant of most rows: a realm with one journey of one node, and an empty one. */
const tiny = (journey = AMSTER()) => ({
  alpha: realmOf([journey]),
  bravo: realmOf([]),
});
/** A realm with the journey that has the three scripted nodes and the journey that uses it, and the five scripts. */
const scripted = (scripts = alphaScripts()) => ({
  alpha: realmOf([PUSH_INNER, PUSH_TEST], scripts),
  bravo: realmOf([]),
});
/** The default tenant: two realms, four journeys with a page node, an inner journey, three scripted nodes. */
const defaultTenant = () => ({
  alpha: realmOf([PUSH_INNER, PUSH_TEST, PROFILE], alphaScripts()),
  bravo: realmOf([AMSTER()]),
});

/** A small tenant of two realms, for the rows that are about what the tenant refuses and not about what a journey holds. */
const twoRealms = () => ({
  alpha: realmOf([AMSTER()]),
  bravo: realmOf([LDAP()]),
});

/** A request for one resource of the tenant, as `failRequests` names it. */
const GET = (fragment, nth) => ({ method: 'GET', path: fragment, nth });
const PUT = (fragment, nth) => ({ method: 'PUT', path: fragment, nth });
const failing = (...requests) => ({
  failRequests: requests.map((request) =>
    request.nth === undefined
      ? { method: request.method, path: request.path }
      : request
  ),
});
const TREES = 'authenticationtrees/trees';

/** A tenant where `journey` is held without one of its nodes (the tenant answers 404 for it). */
const withoutNode = (journey, ...ids) => {
  const copy = clone(journey);
  copy.nodes = copy.nodes.filter((node) => !ids.includes(node._id));
  return copy;
};

const [INNER_NODE] = PUSH_TEST.nodes;
const [PAGE_INNER] = PAGE_NODE.nodes;

// ---------------------------------------------------------------------------------------------------------------------------
// pull: realms/<realm>/journeys/<journey>/<journey>.json, .../nodes/<display name> - <node id>.json, realms/<realm>/scripts/...
// ---------------------------------------------------------------------------------------------------------------------------
add(
  {
    id: 'pull: every realm',
    args: ['pull', 'journeys'],
    world: defaultTenant(),
  },
  {
    id: 'pull: every realm, --no-deps',
    args: ['pull', 'journeys', '--no-deps'],
    world: defaultTenant(),
  },
  {
    id: 'pull: one realm',
    args: ['pull', 'journeys', 'alpha'],
    world: defaultTenant(),
  },
  {
    id: 'pull: the realm is given as alpha/',
    args: ['pull', 'journeys', 'alpha/'],
    world: defaultTenant(),
  },
  {
    id: 'pull: one realm, --no-deps',
    args: ['pull', 'journeys', 'alpha', '--no-deps'],
    world: defaultTenant(),
  },
  {
    id: 'pull: one realm named as a path',
    args: ['pull', 'journeys', '/alpha'],
    world: scripted(),
  },
  {
    id: 'pull: one realm, verbose',
    args: ['pull', 'journeys', 'alpha', '--verbose'],
    world: scripted(),
  },
  {
    id: 'pull: a realm that has no journeys',
    args: ['pull', 'journeys', 'bravo'],
    world: tiny(),
  },
  {
    id: 'pull: every realm, one has no journeys',
    args: ['pull', 'journeys'],
    world: tiny(),
  },
  {
    id: 'pull: a tenant that holds no journeys',
    args: ['pull', 'journeys'],
    world: { alpha: realmOf([]), bravo: realmOf([]) },
  },
  {
    id: 'pull: a realm that the tenant does not list',
    args: ['pull', 'journeys', 'charlie'],
    world: tiny(),
  },
  {
    id: 'pull: a realm that the fake does not hold',
    args: ['pull', 'journeys', 'alpha'],
    world: { bravo: realmOf([AMSTER()]) },
  },
  {
    id: 'pull: the root realm of a Cloud tenant is named',
    args: ['pull', 'journeys', '/'],
    world: tiny(),
  },
  {
    id: 'pull: the root realm of a Cloud tenant is named, a journey is named',
    args: ['pull', 'journeys', '/', '-i', 'amsterService'],
    world: tiny(),
  },
  {
    id: 'pull: the realm is called root',
    args: ['pull', 'journeys', 'root'],
    world: { ...tiny(), root: realmOf([LDAP()]) },
  }
);

// a journey by its id or its name --------------------------------------------------------------------------------------------
add(
  {
    id: 'pull: a journey by its id, the realm is named',
    args: ['pull', 'journeys', 'alpha', '-i', 'ProgressiveProfile'],
    world: defaultTenant(),
  },
  {
    id: 'pull: a journey by its id, --no-deps',
    args: [
      'pull',
      'journeys',
      'alpha',
      '-i',
      'ProgressiveProfile',
      '--no-deps',
    ],
    world: defaultTenant(),
  },
  {
    id: 'pull: a journey by the option of the long form',
    args: ['pull', 'journeys', 'alpha', '--journey-id', 'amsterService'],
    world: tiny(),
  },
  {
    id: 'pull: a journey by its name',
    args: ['pull', 'journeys', 'alpha', '-n', 'amsterService'],
    world: tiny(),
  },
  {
    id: 'pull: a journey that needs an inner journey, by its id',
    args: ['pull', 'journeys', 'alpha', '-i', 'ConfigManagerPushTest'],
    world: scripted(),
  },
  {
    id: 'pull: a journey that needs an inner journey, --no-deps',
    args: [
      'pull',
      'journeys',
      'alpha',
      '-i',
      'ConfigManagerPushTest',
      '--no-deps',
    ],
    world: scripted(),
  },
  {
    id: 'pull: a journey that is an inner journey, by its id',
    args: ['pull', 'journeys', 'alpha', '-i', 'ConfigManagerPushInnerTest'],
    world: scripted(),
  },
  {
    id: 'pull: a journey by its id, the realm is not named, one realm has it',
    args: ['pull', 'journeys', '-i', 'amsterService'],
    world: tiny(),
  },
  {
    id: 'pull: a journey by its id, the realm is not named, both realms have it',
    args: ['pull', 'journeys', '-i', 'amsterService'],
    world: { alpha: realmOf([AMSTER()]), bravo: realmOf([AMSTER(), LDAP()]) },
  },
  {
    id: 'pull: a journey by its id that no realm has',
    args: ['pull', 'journeys', '-i', 'nothing'],
    world: defaultTenant(),
  },
  {
    id: 'pull: a journey by its id that no realm has, in colour',
    args: ['pull', 'journeys', '-i', 'nothing'],
    world: defaultTenant(),
    color: true,
  },
  {
    id: 'pull: a journey by its id that the realm does not have',
    args: ['pull', 'journeys', 'bravo', '-i', 'ProgressiveProfile'],
    world: defaultTenant(),
  },
  {
    id: 'pull: a journey by its id that no realm has, --allow-failures',
    args: ['pull', 'journeys', '-i', 'nothing', '--allow-failures'],
    world: defaultTenant(),
  },
  {
    id: 'pull: a journey by its id in the root realm of a Cloud tenant',
    args: ['pull', 'journeys', '/', '-i', 'Login'],
    world: { ...tiny(), '/': realmOf([journeyOf('root', 'Login')]) },
  },
  {
    id: 'pull: a journey is named in other letters than its id',
    args: ['pull', 'journeys', 'alpha', '-i', 'AMSTERSERVICE'],
    world: tiny(),
  },
  {
    id: 'pull: a journey is named, another one of the realm has missing nodes',
    args: ['pull', 'journeys', 'alpha', '-i', 'amsterService'],
    world: {
      alpha: realmOf([AMSTER(), withoutNode(PUSH_INNER, SCRIPTED_NODE_ID)]),
      bravo: realmOf([]),
    },
  }
);

// the deployments --------------------------------------------------------------------------------------------------------------
add(
  {
    id: 'pull, ForgeOps: every realm, the root realm is one of them',
    args: ['pull', 'journeys'],
    deploy: 'forgeops',
    world: withRoot(tiny()),
  },
  {
    id: 'pull, ForgeOps: the root realm is named',
    args: ['pull', 'journeys', '/'],
    deploy: 'forgeops',
    world: withRoot(tiny()),
  },
  {
    id: 'pull, ForgeOps: a journey is named, the realm is not',
    args: ['pull', 'journeys', '-i', 'Login'],
    deploy: 'forgeops',
    world: withRoot(tiny()),
  },
  {
    id: 'pull, ForgeOps: a journey is named in the root realm',
    args: ['pull', 'journeys', '/', '-i', 'ForgottenUsername'],
    deploy: 'forgeops',
    world: withRoot(tiny()),
  },
  {
    id: 'pull, ForgeOps: a realm below the root realm',
    args: ['pull', 'journeys', '/parent/child'],
    deploy: 'forgeops',
    world: { ...withRoot(tiny()), 'path:parent/child': realmOf([AMSTER()]) },
  },
  {
    id: 'pull, ForgeOps: the realm is called root, the root realm is not',
    args: ['pull', 'journeys', 'root'],
    deploy: 'forgeops',
    world: { ...withRoot(tiny()), root: realmOf([LDAP()]) },
  },
  {
    id: 'pull, ForgeOps: a script of the root realm',
    args: ['pull', 'journeys', '/'],
    deploy: 'forgeops',
    world: { '/': realmOf([PUSH_INNER], alphaScripts()), alpha: realmOf([]) },
  },
  {
    id: 'pull, Classic: every realm, the root realm is one of them',
    args: ['pull', 'journeys'],
    deploy: 'classic',
    world: withRoot(tiny()),
  },
  {
    id: 'pull, Classic: the root realm is named, --no-deps',
    args: ['pull', 'journeys', '/', '--no-deps'],
    deploy: 'classic',
    world: withRoot(tiny()),
  },
  {
    id: 'pull, Classic: a journey that needs an inner journey',
    args: ['pull', 'journeys', 'alpha', '-i', 'ConfigManagerPushTest'],
    deploy: 'classic',
    world: scripted(),
  }
);

// what the tenant refuses -------------------------------------------------------------------------------------------------------
const realmListStatus = (status) => ({
  answerRequests: [
    {
      method: 'GET',
      path: 'global-config/realms',
      status,
      body: { code: status, reason: 'refused', message: 'refused' },
    },
  ],
});
add(
  {
    id: 'pull: the list of realms answers 401',
    args: ['pull', 'journeys'],
    world: tiny(),
    fake: realmListStatus(401),
  },
  {
    id: 'pull: the list of realms answers 403',
    args: ['pull', 'journeys'],
    world: tiny(),
    fake: realmListStatus(403),
  },
  {
    id: 'pull: the list of realms answers 404',
    args: ['pull', 'journeys'],
    world: tiny(),
    fake: realmListStatus(404),
  },
  {
    id: 'pull: the list of realms answers 500',
    args: ['pull', 'journeys'],
    world: tiny(),
    fake: failing(GET('global-config/realms')),
  },
  {
    id: 'pull: the list of realms is empty',
    args: ['pull', 'journeys'],
    world: tiny(),
    fake: {
      answerRequests: [
        {
          method: 'GET',
          path: 'global-config/realms',
          body: { result: [], resultCount: 0 },
        },
      ],
    },
  },
  {
    id: 'pull: the list of the journeys of one of two realms cannot be read',
    args: ['pull', 'journeys'],
    world: twoRealms(),
    fake: failing(
      GET(
        '/realms/alpha/realm-config/authentication/authenticationtrees/trees?'
      )
    ),
  },
  {
    id: 'pull: the list of the journeys of the second of two realms cannot be read',
    args: ['pull', 'journeys'],
    world: twoRealms(),
    fake: failing(
      GET(
        '/realms/bravo/realm-config/authentication/authenticationtrees/trees?'
      )
    ),
  },
  {
    id: 'pull: the list of the journeys of the first of two realms cannot be read, --allow-failures',
    args: ['pull', 'journeys', '--allow-failures'],
    world: twoRealms(),
    fake: failing(
      GET(
        '/realms/alpha/realm-config/authentication/authenticationtrees/trees?'
      )
    ),
  },
  {
    id: 'pull: the list of the journeys of a named realm cannot be read',
    args: ['pull', 'journeys', 'bravo'],
    world: twoRealms(),
    fake: failing(
      GET(
        '/realms/bravo/realm-config/authentication/authenticationtrees/trees?'
      )
    ),
  },
  {
    id: 'pull: the tree of one journey cannot be read',
    args: ['pull', 'journeys', 'alpha'],
    world: defaultTenant(),
    fake: failing(GET(`${TREES}/ProgressiveProfile`)),
  },
  {
    id: 'pull: the tree of one journey cannot be read, --allow-failures',
    args: ['pull', 'journeys', 'alpha', '--allow-failures'],
    world: defaultTenant(),
    fake: failing(GET(`${TREES}/ProgressiveProfile`)),
  },
  {
    id: 'pull: the tree of the journey that is named cannot be read',
    args: ['pull', 'journeys', 'alpha', '-i', 'ProgressiveProfile'],
    world: defaultTenant(),
    fake: failing(GET(`${TREES}/ProgressiveProfile`)),
  },
  {
    id: 'pull: the tree of another journey than the one that is named cannot be read',
    args: ['pull', 'journeys', 'alpha', '-i', 'ProgressiveProfile'],
    world: defaultTenant(),
    fake: failing(GET(`${TREES}/ConfigManagerPushTest`)),
  },
  {
    id: 'pull: the trees of two journeys cannot be read',
    args: ['pull', 'journeys', 'alpha'],
    world: defaultTenant(),
    fake: failing(
      GET(`${TREES}/ProgressiveProfile`),
      GET(`${TREES}/ConfigManagerPushTest`)
    ),
  },
  {
    id: 'pull: a node of one journey cannot be read',
    args: ['pull', 'journeys', 'alpha'],
    world: defaultTenant(),
    fake: failing(
      GET(`nodes/PatchObjectNode/${nodeOf(PROFILE, 'PatchObjectNode')._id}`)
    ),
  },
  {
    id: 'pull: a node of one journey cannot be read, --verbose',
    args: ['pull', 'journeys', 'alpha', '--verbose'],
    world: tiny(PROFILE),
    fake: failing(GET(`nodes/PageNode/${PAGE_NODE._id}`)),
  },
  {
    id: 'pull: a node of the journey that is named cannot be read',
    args: ['pull', 'journeys', 'alpha', '-i', 'ProgressiveProfile'],
    world: tiny(PROFILE),
    fake: failing(GET(`nodes/PageNode/${PAGE_NODE._id}`)),
  },
  {
    id: 'pull: an inner node of a page node cannot be read',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(PROFILE),
    fake: failing(GET(`nodes/AttributeCollectorNode/${PAGE_INNER._id}`)),
  }
);

// a node that the tenant does not have (the tenant answers 404) --------------------------------------------------------------------
add(
  {
    id: 'pull: a node that the tenant does not have',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(withoutNode(PROFILE, PROFILE.nodes[0]._id)),
  },
  {
    id: 'pull: a node that the tenant does not have, in colour',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(withoutNode(PROFILE, PROFILE.nodes[0]._id)),
    color: true,
  },
  {
    id: 'pull: a node that the tenant does not have, --verbose',
    args: ['pull', 'journeys', 'alpha', '--verbose'],
    world: tiny(withoutNode(PROFILE, PROFILE.nodes[0]._id)),
  },
  {
    id: 'pull: a node that the tenant does not have, --allow-failures',
    args: ['pull', 'journeys', 'alpha', '--allow-failures'],
    world: tiny(withoutNode(PROFILE, PROFILE.nodes[0]._id)),
  },
  {
    id: 'pull: three nodes of one journey that the tenant does not have',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(
      withoutNode(PUSH_INNER, ...PUSH_INNER.nodes.map((node) => node._id))
    ),
    // the library reads the nodes of a journey together and names the first that fails
    whicheverFirst: PUSH_INNER.nodes.map((node) => node._id),
  },
  {
    id: 'pull: nodes of two journeys that the tenant does not have',
    args: ['pull', 'journeys', 'alpha'],
    world: {
      alpha: realmOf([
        withoutNode(PROFILE, PROFILE.nodes[0]._id),
        withoutNode(PUSH_INNER, SCRIPTED_NODE_ID),
        AMSTER(),
      ]),
    },
  },
  {
    id: 'pull: the page node that the tenant does not have',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(withoutNode(PROFILE, PAGE_NODE._id)),
  },
  {
    id: 'pull: an inner node of a page node that the tenant does not have',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(withoutNode(PROFILE, PAGE_INNER._id)),
  },
  {
    id: 'pull: a node that the tenant does not have, the journey is named',
    args: ['pull', 'journeys', 'alpha', '-i', 'ConfigManagerPushInnerTest'],
    world: tiny(withoutNode(PUSH_INNER, SCRIPTED_NODE_ID)),
  },
  {
    id: 'pull: a node that the tenant does not have, another journey is named',
    args: ['pull', 'journeys', 'alpha', '-i', 'amsterService'],
    world: {
      alpha: realmOf([AMSTER(), withoutNode(PROFILE, PROFILE.nodes[0]._id)]),
    },
  },
  {
    id: 'pull: a node that the tenant does not have, in the inner journey of the journey that is named',
    args: ['pull', 'journeys', 'alpha', '-i', 'ConfigManagerPushTest'],
    world: {
      alpha: realmOf(
        [PUSH_TEST, withoutNode(PUSH_INNER, SCRIPTED_NODE_ID)],
        alphaScripts()
      ),
    },
  },
  {
    id: 'pull: the inner journey of the journey that is named is not on the tenant',
    args: ['pull', 'journeys', 'alpha', '-i', 'ConfigManagerPushTest'],
    world: tiny(PUSH_TEST),
  },
  {
    id: 'pull: the inner journey of the journey that is named is not on the tenant, --no-deps',
    args: [
      'pull',
      'journeys',
      'alpha',
      '-i',
      'ConfigManagerPushTest',
      '--no-deps',
    ],
    world: tiny(PUSH_TEST),
  },
  {
    id: 'pull: the inner journey is not on the tenant, no journey is named',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(PUSH_TEST),
  }
);

// the scripts of the scripted nodes ---------------------------------------------------------------------------------------------
const withoutScript = (world, ...ids) => ({
  ...world,
  alpha: {
    ...world.alpha,
    scripts: world.alpha.scripts.filter((script) => !ids.includes(script._id)),
  },
});
add(
  {
    id: 'pull: a script that the tenant does not have',
    args: ['pull', 'journeys', 'alpha'],
    world: withoutScript(scripted(), DEBUG_SCRIPT),
  },
  {
    id: 'pull: a script that the tenant does not have, --no-deps',
    args: ['pull', 'journeys', 'alpha', '--no-deps'],
    world: withoutScript(scripted(), DEBUG_SCRIPT),
  },
  {
    id: 'pull: a script that the tenant does not have, --allow-failures',
    args: ['pull', 'journeys', 'alpha', '--allow-failures'],
    world: withoutScript(scripted(), DEBUG_SCRIPT),
  },
  {
    id: 'pull: a script that the tenant does not have, the journey is named',
    args: ['pull', 'journeys', 'alpha', '-i', 'ConfigManagerPushInnerTest'],
    world: withoutScript(scripted(), DEBUG_SCRIPT),
  },
  {
    id: 'pull: a script that the tenant cannot read',
    args: ['pull', 'journeys', 'alpha'],
    world: scripted(),
    fake: failing(GET(`/scripts/${NEXT_GEN_SCRIPT}`)),
  },
  {
    id: 'pull: no script that the nodes name is on the tenant',
    args: ['pull', 'journeys', 'alpha'],
    world: withoutScript(
      scripted(),
      DEBUG_SCRIPT,
      GROOVY_SCRIPT,
      NEXT_GEN_SCRIPT
    ),
  },
  {
    id: 'pull: the realm has no store of scripts',
    args: ['pull', 'journeys', 'alpha'],
    world: scripted(),
    fake: { scriptStore: {} },
  },
  {
    id: 'pull: the files of the scripts are there already',
    args: ['pull', 'journeys', 'alpha'],
    world: scripted(),
    files: {
      [`realms/alpha/scripts/scripts-config/${DEBUG_SCRIPT}.json`]:
        '{"old":true}\n',
      [`realms/alpha/scripts/scripts-config/${GROOVY_SCRIPT}.json`]:
        '{"old":true}\n',
    },
  },
  {
    id: 'pull: the files of the scripts are there already, --no-deps',
    args: ['pull', 'journeys', 'alpha', '--no-deps'],
    world: scripted(),
    files: {
      [`realms/alpha/scripts/scripts-config/${DEBUG_SCRIPT}.json`]:
        '{"old":true}\n',
    },
  },
  {
    id: 'pull: the content of a script is there, its file is not',
    args: ['pull', 'journeys', 'alpha'],
    world: scripted(),
    files: {
      'realms/alpha/scripts/scripts-content/SCRIPTED_DECISION_NODE/Test Next Gen.js':
        '// old\n',
    },
  },
  {
    id: 'pull: two nodes name one script',
    args: ['pull', 'journeys', 'alpha'],
    world: {
      alpha: realmOf(
        [
          withNode(
            PUSH_INNER,
            SCRIPTED_NODE_ID,
            'aaaaaaaa-0000-4000-8000-000000000001',
            {}
          ),
        ],
        alphaScripts()
      ),
    },
  },
  {
    id: 'pull: a script whose name is a path',
    args: ['pull', 'journeys', 'alpha'],
    world: {
      alpha: realmOf(
        [PUSH_INNER],
        alphaScripts().map((script) =>
          script._id === DEBUG_SCRIPT ? { ...script, name: '../a/b' } : script
        )
      ),
    },
  },
  {
    id: 'pull: a script whose context is a path',
    args: ['pull', 'journeys', 'alpha'],
    world: {
      alpha: realmOf(
        [PUSH_INNER],
        alphaScripts().map((script) =>
          script._id === DEBUG_SCRIPT
            ? { ...script, context: '../ctx' }
            : script
        )
      ),
    },
  },
  {
    id: 'pull: a script whose text holds a placeholder and an ESV placeholder',
    args: ['pull', 'journeys', 'alpha'],
    world: {
      alpha: realmOf(
        [PUSH_INNER],
        alphaScripts().map((script) =>
          script._id === DEBUG_SCRIPT
            ? {
                ...script,
                text: 'var a = "${HOST}"; var b = "&{esv.zion.url}";\n',
              }
            : script
        )
      ),
    },
  }
);

// ids and names that are not names of files ----------------------------------------------------------------------------------------
/** A tenant with the one-node journey under another id. */
const named = (id) => tiny(renamed(AMSTER(), id));
const withDisplayName = (journey, displayName) => {
  const copy = clone(journey);
  for (const entry of Object.values(copy.tree.nodes))
    entry.displayName = displayName;
  return copy;
};
add(
  {
    id: 'pull: a journey whose id is a path',
    args: ['pull', 'journeys', 'alpha'],
    world: named('a/b'),
  },
  {
    id: 'pull: a journey whose id is two dots',
    args: ['pull', 'journeys', 'alpha'],
    world: named('..'),
  },
  {
    id: 'pull: a journey whose id is one dot',
    args: ['pull', 'journeys', 'alpha'],
    world: named('.'),
  },
  {
    id: 'pull: a journey whose id holds a percent sign',
    args: ['pull', 'journeys', 'alpha'],
    world: named('a%2Fb'),
  },
  {
    id: 'pull: a journey whose id holds a colon and a backslash',
    args: ['pull', 'journeys', 'alpha'],
    world: {
      alpha: realmOf([renamed(AMSTER(), 'C:x'), renamed(LDAP(), 'a\\b')]),
    },
  },
  {
    id: 'pull: a journey whose id holds a placeholder',
    args: ['pull', 'journeys', 'alpha'],
    world: named('${x}'),
  },
  {
    id: 'pull: a journey whose id holds a control character',
    args: ['pull', 'journeys', 'alpha'],
    world: named('a\u001b[31mb'),
  },
  {
    id: 'pull: a journey whose id holds the control character U+009B, a script of its node is not on the tenant',
    args: ['pull', 'journeys', 'alpha'],
    world: withoutScript(
      { alpha: realmOf([renamed(PUSH_INNER, 'a\u009b31mb')], alphaScripts()) },
      DEBUG_SCRIPT
    ),
  },
  {
    id: 'pull: a journey whose id is long',
    args: ['pull', 'journeys', 'alpha'],
    world: named('J'.repeat(300)),
  },
  {
    id: 'pull: a journey whose id is empty',
    args: ['pull', 'journeys', 'alpha'],
    world: named(''),
  },
  {
    id: 'pull: a journey whose id is a name that Windows reserves',
    args: ['pull', 'journeys', 'alpha'],
    world: named('CON'),
  },
  {
    id: 'pull: a journey whose id starts with two dots',
    args: ['pull', 'journeys', 'alpha'],
    world: named('..foo'),
  },
  {
    id: 'pull: a journey whose id ends with a dot',
    args: ['pull', 'journeys', 'alpha'],
    world: named('a.'),
  },
  {
    id: 'pull: a journey whose id holds a space and an accent',
    args: ['pull', 'journeys', 'alpha'],
    world: named('é b'),
  },
  {
    id: 'pull: a journey whose id is a lone surrogate',
    args: ['pull', 'journeys', 'alpha'],
    world: named('a\ud800b'),
  },
  {
    id: 'pull: a realm whose name holds a control character',
    args: ['pull', 'journeys', 'a\u001b[31mb'],
    world: { 'a\u001b[31mb': realmOf([AMSTER()]), alpha: realmOf([]) },
  },
  {
    id: 'pull: a journey whose id is __proto__',
    args: ['pull', 'journeys', 'alpha'],
    world: named('__proto__'),
  },
  {
    id: 'pull: a journey whose id is constructor',
    args: ['pull', 'journeys', 'alpha'],
    world: named('constructor'),
  },
  {
    id: 'pull: a journey is named __proto__',
    args: ['pull', 'journeys', 'alpha', '-i', '__proto__'],
    world: named('__proto__'),
  },
  {
    id: 'pull: a journey whose id is journeys, one is nodes',
    args: ['pull', 'journeys', 'alpha'],
    world: {
      alpha: realmOf([renamed(AMSTER(), 'journeys'), renamed(LDAP(), 'nodes')]),
    },
  },
  {
    id: 'pull: two journeys whose ids differ only in case',
    args: ['pull', 'journeys', 'alpha'],
    world: {
      alpha: realmOf([renamed(AMSTER(), 'same'), renamed(LDAP(), 'SAME')]),
    },
  },
  {
    id: 'pull: a realm whose name is a path',
    args: ['pull', 'journeys', '..'],
    world: { '..': realmOf([AMSTER()]), alpha: realmOf([]) },
  },
  {
    id: 'pull: a node without a display name',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(withDisplayName(AMSTER(), undefined)),
  },
  {
    id: 'pull: a node whose display name is empty',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(withDisplayName(AMSTER(), '')),
  },
  {
    id: 'pull: a node whose display name is a path',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(withDisplayName(AMSTER(), '../../x')),
  },
  {
    id: 'pull: a node whose display name is long',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(withDisplayName(AMSTER(), 'N'.repeat(300))),
  },
  {
    id: 'pull: a node whose display name holds a slash and a colon',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(withDisplayName(AMSTER(), 'a/b: c')),
  },
  {
    id: 'pull: two nodes with one display name',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(
      (() => {
        const journey = withNode(
          AMSTER(),
          AMSTER().nodes[0]._id,
          'bbbbbbbb-0000-4000-8000-000000000002',
          {}
        );
        journey.tree.nodes['bbbbbbbb-0000-4000-8000-000000000002'].displayName =
          journey.tree.nodes[AMSTER().nodes[0]._id].displayName;
        return journey;
      })()
    ),
  },
  {
    id: 'pull: two nodes whose display names differ only in case',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(
      (() => {
        const journey = withNode(
          AMSTER(),
          AMSTER().nodes[0]._id,
          'bbbbbbbb-0000-4000-8000-000000000003',
          {}
        );
        journey.tree.nodes['bbbbbbbb-0000-4000-8000-000000000003'].displayName =
          'ADDED';
        journey.tree.nodes[AMSTER().nodes[0]._id].displayName = 'added';
        return journey;
      })()
    ),
  }
);

// the files that are in the way -------------------------------------------------------------------------------------------------
const PROFILE_TREE_FILE =
  'realms/alpha/journeys/amsterService/amsterService.json';
add(
  {
    id: 'pull: the file of the journey is there and read-only',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(),
    files: { [PROFILE_TREE_FILE]: '{"old":true}\n' },
    chmod: { [PROFILE_TREE_FILE]: 0o444 },
  },
  {
    id: 'pull: the folder of the journey is read-only',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(),
    files: { 'realms/alpha/journeys/amsterService/keep.txt': 'keep\n' },
    chmod: { 'realms/alpha/journeys/amsterService': 0o555 },
  },
  {
    id: 'pull: the folder of the journeys is a file',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(),
    files: { 'realms/alpha/journeys': 'not a folder\n' },
  },
  {
    id: 'pull: the folder of the realm is a file',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(),
    files: { 'realms/alpha': 'not a folder\n' },
  },
  {
    id: 'pull: the file of the journey is a folder',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(),
    dirs: [PROFILE_TREE_FILE],
  },
  {
    id: 'pull: the folder of the journey is a link that leads out of the tree',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(),
    outside: { 'outside-journey/keep.txt': 'keep\n' },
    links: { 'realms/alpha/journeys/amsterService': 'outside-journey' },
  },
  {
    id: 'pull: the file of the journey is a link to a file outside the tree',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(),
    outside: { 'outside.json': '{"outside":true}\n' },
    links: { [PROFILE_TREE_FILE]: 'outside.json' },
  },
  {
    id: 'pull: the folder of the nodes is a link that leads out of the tree',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(),
    outside: { 'outside-nodes/keep.txt': 'keep\n' },
    links: { 'realms/alpha/journeys/amsterService/nodes': 'outside-nodes' },
  },
  {
    id: 'pull: the folder of the journeys is a link that leads out of the tree',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(),
    outside: { 'outside-journeys/keep.txt': 'keep\n' },
    links: { 'realms/alpha/journeys': 'outside-journeys' },
  },
  {
    id: 'pull: the folder of the scripts is a link that leads out of the tree',
    args: ['pull', 'journeys', 'alpha'],
    world: scripted(),
    outside: { 'outside-scripts/keep.txt': 'keep\n' },
    links: { 'realms/alpha/scripts': 'outside-scripts' },
  },
  {
    id: 'pull: the working directory is named',
    args: ['pull', 'journeys', 'alpha', '-D', 'config'],
    world: scripted(),
  },
  {
    id: 'pull: a file of an earlier pull is replaced, a file that is not of the pull stays',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(),
    files: {
      [PROFILE_TREE_FILE]: '{"old":true}\n',
      'realms/alpha/journeys/amsterService/notes.txt': 'keep\n',
      'realms/alpha/journeys/old/old.json': '{"gone":true}\n',
    },
  }
);

// --clean ------------------------------------------------------------------------------------------------------------------------------
const STALE = {
  'realms/alpha/journeys/ConfigManagerPushInnerTest/nodes/Stale - 11111111-1111-4111-8111-111111111111.json':
    '{"stale":true}\n',
  'realms/alpha/journeys/ConfigManagerPushInnerTest/nodes/Stale page - 22222222-2222-4222-8222-222222222222/Inner.json':
    '{"stale":true}\n',
  'realms/alpha/journeys/Gone/Gone.json': '{"gone":true}\n',
  'realms/alpha/journeys/Gone/nodes/Gone - 33333333-3333-4333-8333-333333333333.json':
    '{"gone":true}\n',
  'realms/alpha/journeys/stray.txt': 'stray\n',
  'realms/alpha/scripts/scripts-config/44444444-4444-4444-8444-444444444444.json':
    '{"stale":true}\n',
  'realms/bravo/journeys/Bravo/Bravo.json': '{"bravo":true}\n',
};
add(
  {
    id: 'pull, --clean: a stale node, a stale journey, a stray file',
    args: ['pull', 'journeys', 'alpha', '--clean'],
    world: scripted(),
    files: STALE,
  },
  {
    id: 'pull, --clean: a file next to the file of a journey that is pulled, a stale node below it',
    args: ['pull', 'journeys', 'alpha', '--clean'],
    world: tiny(),
    files: {
      'realms/alpha/journeys/amsterService/notes.txt': 'keep\n',
      'realms/alpha/journeys/amsterService/nodes/Stale - 55555555-5555-4555-8555-555555555555.json':
        '{"stale":true}\n',
    },
  },
  {
    id: 'pull, --clean: the working directory is named',
    args: ['pull', 'journeys', 'alpha', '--clean', '-D', 'config'],
    world: scripted(),
    files: Object.fromEntries(
      Object.entries(STALE).map(([file, text]) => [`config/${file}`, text])
    ),
  },
  {
    id: 'pull, --clean: the same files without the option',
    args: ['pull', 'journeys', 'alpha'],
    world: scripted(),
    files: STALE,
  },
  {
    id: 'pull, --clean: every realm',
    args: ['pull', 'journeys', '--clean'],
    world: scripted(),
    files: STALE,
  },
  {
    id: 'pull, --clean: --no-deps',
    args: ['pull', 'journeys', 'alpha', '--clean', '--no-deps'],
    world: scripted(),
    files: STALE,
  },
  {
    id: 'pull, --clean: a journey is named',
    args: [
      'pull',
      'journeys',
      'alpha',
      '-i',
      'ConfigManagerPushInnerTest',
      '--clean',
    ],
    world: scripted(),
    files: STALE,
  },
  {
    id: 'pull, --clean: a journey is named that needs an inner journey',
    args: [
      'pull',
      'journeys',
      'alpha',
      '-i',
      'ConfigManagerPushTest',
      '--clean',
    ],
    world: scripted(),
    files: STALE,
  },
  {
    id: 'pull, --clean: a journey that cannot be read',
    args: ['pull', 'journeys', 'alpha', '--clean'],
    world: {
      alpha: realmOf([withoutNode(PUSH_INNER, SCRIPTED_NODE_ID), AMSTER()]),
    },
    files: {
      ...STALE,
      'realms/alpha/journeys/ConfigManagerPushInnerTest/ConfigManagerPushInnerTest.json':
        '{"earlier":true}\n',
    },
  },
  {
    id: 'pull, --clean: a journey cannot be read in each of two realms',
    args: ['pull', 'journeys', '--clean'],
    // bravo has a journey that is written, so the library has its folder in the files before the failure of alpha is read: the
    // line of each realm names its own realm, and the realms are in the order of their names, not the order that they were seen in
    world: { alpha: realmOf([AMSTER()]), bravo: realmOf([AMSTER(), LDAP()]) },
    files: {
      'realms/alpha/journeys/Gone/Gone.json': '{"gone":true}\n',
      'realms/bravo/journeys/Gone/Gone.json': '{"gone":true}\n',
    },
    fake: failing(
      GET(
        '/realms/alpha/realm-config/authentication/authenticationtrees/trees/amsterService'
      ),
      GET(
        '/realms/bravo/realm-config/authentication/authenticationtrees/trees/ldapService'
      )
    ),
  },
  {
    id: 'pull, --clean: every realm, a realm that has no journeys and no folder',
    args: ['pull', 'journeys', '--clean'],
    world: tiny(),
  },
  {
    id: 'pull, --clean: a journey is named, a file in the folder of the journey is no node',
    args: ['pull', 'journeys', 'alpha', '-i', 'amsterService', '--clean'],
    world: tiny(),
    files: {
      'realms/alpha/journeys/amsterService/notes.txt': 'keep\n',
      'realms/alpha/journeys/amsterService/nodes/Stale - 55555555-5555-4555-8555-555555555555.json':
        '{"stale":true}\n',
    },
  },
  {
    id: 'pull, --clean: the list of the journeys of the realm cannot be read',
    args: ['pull', 'journeys', 'alpha', '--clean'],
    world: scripted(),
    files: STALE,
    fake: failing(
      GET(
        '/realms/alpha/realm-config/authentication/authenticationtrees/trees?'
      )
    ),
  },
  {
    id: 'pull, --clean: a realm that has no journeys',
    args: ['pull', 'journeys', 'bravo', '--clean'],
    world: scripted(),
    files: STALE,
  },
  {
    id: 'pull, --clean: the folder of the nodes is a link that leads out of the tree',
    args: ['pull', 'journeys', 'alpha', '--clean'],
    world: tiny(),
    outside: { 'outside-nodes/sentinel.txt': 'sentinel\n' },
    links: { 'realms/alpha/journeys/amsterService/nodes': 'outside-nodes' },
  },
  {
    id: 'pull, --clean: the folder of the journey is a link that leads out of the tree',
    args: ['pull', 'journeys', 'alpha', '--clean'],
    world: tiny(),
    outside: { 'outside-journey/nodes/sentinel.txt': 'sentinel\n' },
    links: { 'realms/alpha/journeys/amsterService': 'outside-journey' },
  },
  {
    id: 'pull, --clean: a file outside the config folder',
    args: ['pull', 'journeys', 'alpha', '--clean'],
    world: tiny(),
    outside: { 'sentinel.txt': 'sentinel\n' },
  }
);

// what a journey holds ------------------------------------------------------------------------------------------------------------
/** A copy of a journey with one more node in the tenant and the tree: `node` is the body, `entry` the entry of the tree. */
function plusNode(journey, node, entry = {}) {
  const copy = clone(journey);
  copy.nodes.push(node);
  copy.tree.nodes[node._id] = {
    connections: { true: 'e301438c-0bd0-429c-ab0c-66126501069a' },
    displayName: node._type.name,
    nodeType: node._type._id,
    x: 100,
    y: 100,
    ...entry,
  };
  return copy;
}
/** A copy of a journey with a member of a node changed. */
const editNode = (journey, id, change) => {
  const copy = clone(journey);
  Object.assign(
    copy.nodes.find((node) => node._id === id),
    change
  );
  return copy;
};
const DEVICE_USED = 'cccccccc-0000-4000-8000-000000000001';
/** A script that only a node that does not use its script names, so that a read of it tells that the node was asked for its script. */
const UNUSED_SCRIPT = '832807d9-fb5d-4810-88ef-6e0a1aa89924';
const DEVICE_UNUSED = 'cccccccc-0000-4000-8000-000000000002';
const withDevices = (journey = PUSH_INNER) =>
  plusNode(
    plusNode(journey, deviceMatch(DEVICE_USED, NEXT_GEN_SCRIPT, true)),
    deviceMatch(DEVICE_UNUSED, UNUSED_SCRIPT, false)
  );
const customPage = (journey) => {
  const copy = clone(journey);
  const page = copy.nodes.find((node) => node._type._id === 'PageNode');
  page._type._id = 'CustomPageNode';
  copy.tree.nodes[page._id].nodeType = 'CustomPageNode';
  return copy;
};
const secretLooking = {
  password: 'not-a-real-password',
  clientSecret: 'not-a-real-secret',
};

add(
  {
    id: 'pull: a page node with its inner nodes',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(REGISTRATION),
  },
  {
    id: 'pull: a custom page node with its inner nodes',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(customPage(PROFILE)),
  },
  {
    id: 'pull: scripted nodes with a script of each language',
    args: ['pull', 'journeys', 'alpha', '-i', 'ConfigManagerPushInnerTest'],
    world: scripted(),
  },
  {
    id: 'pull: a node uses a default script of the tenant',
    args: ['pull', 'journeys', 'alpha'],
    world: scripted(alphaScriptsWithDefault()),
  },
  {
    id: 'pull: a node uses a default script of the tenant, the journey is named',
    args: ['pull', 'journeys', 'alpha', '-i', 'ConfigManagerPushInnerTest'],
    world: scripted(alphaScriptsWithDefault()),
  },
  {
    id: 'pull: a node that has no script, and one that uses none',
    args: ['pull', 'journeys', 'alpha'],
    world: {
      alpha: realmOf(
        [editNode(withDevices(), SCRIPTED_NODE_ID, { script: '[Empty]' })],
        alphaScripts()
      ),
    },
  },
  {
    id: 'pull: a node that uses its script, and one that does not, --no-deps',
    args: ['pull', 'journeys', 'alpha', '--no-deps'],
    world: { alpha: realmOf([withDevices()], alphaScripts()) },
  },
  {
    id: 'pull: a scripted node inside a page node',
    args: ['pull', 'journeys', 'alpha'],
    world: (() => {
      const journey = plusNode(
        PROFILE,
        deviceMatch(DEVICE_USED, NEXT_GEN_SCRIPT, true),
        {
          connections: {},
        }
      );
      const inner = journey.nodes.find((node) => node._id === DEVICE_USED);
      journey.nodes = journey.nodes.filter((node) => node !== inner);
      delete journey.tree.nodes[DEVICE_USED];
      journey.nodes.push(inner);
      const page = journey.nodes.find((node) => node._id === PAGE_NODE._id);
      page.nodes.push({
        _id: DEVICE_USED,
        nodeType: 'DeviceMatchNode',
        nodeVersion: '1.0',
        displayName: 'Device Match',
      });
      return { alpha: realmOf([journey], alphaScripts()), bravo: realmOf([]) };
    })(),
  },
  {
    id: 'pull: a journey that holds a placeholder and an ESV placeholder in a node',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(
      editNode(AMSTER(), AMSTER().nodes[0]._id, {
        authorizedKeys: '${HOST}/keys',
        note: '\\${escaped}',
        url: 'https://&{esv.zion.url}/am',
      })
    ),
  },
  {
    id: 'pull: a journey that holds a member that looks like a secret',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(editNode(AMSTER(), AMSTER().nodes[0]._id, secretLooking)),
  },
  {
    id: 'pull: a node whose type has a version that is not 1.0',
    args: ['pull', 'journeys', 'alpha'],
    world: (() => {
      const journey = clone(AMSTER());
      journey.tree.nodes[journey.nodes[0]._id].version = '2.0';
      return tiny(journey);
    })(),
  },
  {
    id: 'pull: a journey that needs an inner journey, the exports of the designer, --no-deps',
    args: [
      'pull',
      'journeys',
      'alpha',
      '-i',
      'RecognizeFrontChannel',
      '--no-deps',
    ],
    world: {
      alpha: realmOf([
        exportedJourney('RecognizeFrontChannel'),
        exportedJourney('iExistingSession'),
      ]),
    },
  },
  {
    id: 'pull: a journey with a back channel node and nodes of the designer, no journey is named',
    args: ['pull', 'journeys', 'alpha', '--no-deps'],
    world: {
      alpha: realmOf([
        exportedJourney('RecognizeBackChannelSuccess'),
        exportedJourney('RadioChoice'),
      ]),
    },
  }
);

// inner journeys: a diamond, a circle, one that is its own inner journey -----------------------------------------------------------------
/** A journey that has one inner journey node for each name: the nodes follow one another, the last one ends the journey. */
function evaluating(id, ...inner) {
  const copy = clone(PUSH_TEST);
  const [template] = copy.nodes;
  copy.tree._id = id;
  copy.nodes = [];
  copy.tree.nodes = {};
  const nodeId = (at) => `dddddddd-0000-4000-8000-00000000000${at}`;
  inner.forEach((name, at) => {
    copy.nodes.push({ ...clone(template), _id: nodeId(at), tree: name });
    copy.tree.nodes[nodeId(at)] = {
      ...clone(PUSH_TEST.tree.nodes[template._id]),
      displayName: `Inner ${name}`,
    };
    if (at + 1 < inner.length) {
      copy.tree.nodes[nodeId(at)].connections.true = nodeId(at + 1);
    }
  });
  copy.tree.entryNodeId = nodeId(0);
  return copy;
}
/** A journey that has no inner journey: the one journey of the exports that has one node and ends the journey. */
const leaf = (id) => renamed(AMSTER(), id);
const diamond = () => [
  evaluating('top', 'left', 'right'),
  evaluating('left', 'bottom'),
  evaluating('right', 'bottom'),
  leaf('bottom'),
];
const circle = () => [
  evaluating('first', 'second'),
  evaluating('second', 'first'),
];
/** `ProgressiveProfile` with the entry of one node left out of its tree, which the validation of a journey finds. */
function withFinding() {
  const journey = clone(PROFILE);
  delete journey.tree.nodes[nodeOf(PROFILE, 'PatchObjectNode')._id];
  return journey;
}
add(
  {
    id: 'pull: a diamond of inner journeys, the top is named',
    args: ['pull', 'journeys', 'alpha', '-i', 'top'],
    world: { alpha: realmOf(diamond()) },
  },
  {
    id: 'pull: a diamond of inner journeys, the top is named, --no-deps',
    args: ['pull', 'journeys', 'alpha', '-i', 'top', '--no-deps'],
    world: { alpha: realmOf(diamond()) },
  },
  {
    id: 'pull: a diamond of inner journeys, a journey in the middle is named',
    args: ['pull', 'journeys', 'alpha', '-i', 'left'],
    world: { alpha: realmOf(diamond()) },
  },
  {
    id: 'pull: a circle of inner journeys, no journey is named',
    args: ['pull', 'journeys', 'alpha'],
    world: { alpha: realmOf(circle()) },
  },
  {
    id: 'pull: a circle of inner journeys, one is named',
    args: ['pull', 'journeys', 'alpha', '-i', 'first'],
    world: { alpha: realmOf(circle()) },
  },
  {
    id: 'pull: a journey that is its own inner journey, it is named',
    args: ['pull', 'journeys', 'alpha', '-i', 'self'],
    world: { alpha: realmOf([evaluating('self', 'self')]) },
  },
  {
    id: 'pull: a journey that has an inner journey of another realm only',
    args: ['pull', 'journeys', 'alpha', '-i', 'outer'],
    world: {
      alpha: realmOf([evaluating('outer', 'elsewhere')]),
      bravo: realmOf([leaf('elsewhere')]),
    },
  },
  {
    id: 'pull: a journey whose inner journey node names no journey',
    args: ['pull', 'journeys', 'alpha', '-i', 'dangling'],
    world: {
      alpha: realmOf([
        (() => {
          const journey = evaluating('dangling', 'x');
          delete journey.nodes[0].tree;
          return journey;
        })(),
      ]),
    },
  },
  {
    id: 'pull: a journey that has a validation finding',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(withFinding()),
  },
  {
    id: 'pull: a journey that has a validation finding, in colour',
    args: ['pull', 'journeys', 'alpha'],
    world: tiny(withFinding()),
    color: true,
  },
  {
    id: 'pull: a journey that has a validation finding, --verbose',
    args: ['pull', 'journeys', 'alpha', '--verbose'],
    world: tiny(withFinding()),
  },
  {
    id: 'pull: a journey that has a validation finding, it is named',
    args: ['pull', 'journeys', 'alpha', '-i', 'ProgressiveProfile'],
    world: tiny(withFinding()),
  },
  {
    id: 'pull: a journey that has a validation finding, in the first of two realms only',
    args: ['pull', 'journeys'],
    world: { alpha: realmOf([withFinding()]), bravo: realmOf([AMSTER()]) },
  },
  {
    id: 'pull: a journey that has a validation finding, in the second of two realms only',
    args: ['pull', 'journeys'],
    world: { alpha: realmOf([AMSTER()]), bravo: realmOf([withFinding()]) },
  }
);

// a journey that starts another one by a back channel node ------------------------------------------------------------------------
/** The back channel node of the exports (the one of `RecognizeFrontChannel`): the node that starts a journey for another subject. */
const BACK_CHANNEL = nodeOf(
  exportedJourney('RecognizeFrontChannel'),
  'BackChannelInitNode'
);
const ENDS = {
  success: '70e691a5-1e33-4ac3-a356-e7b6d60d92e0',
  failure: 'e301438c-0bd0-429c-ab0c-66126501069a',
};
/**
 * A journey whose one node is the back channel node of the exports with the member `tree`, which names the journey that it starts
 * (the node and its place in the tree are those of `evaluating`, with the body and the outcomes of the back channel node).
 */
function startingBackChannel(id, name) {
  const copy = evaluating(id, name);
  const [node] = copy.nodes;
  copy.nodes[0] = { ...clone(BACK_CHANNEL), _id: node._id, tree: name };
  copy.tree.nodes[node._id] = {
    ...copy.tree.nodes[node._id],
    connections: { created: ENDS.success, error: ENDS.failure },
    displayName: 'Backchannel Initialize',
    nodeType: 'BackChannelInitNode',
  };
  return copy;
}
const STARTS = (id = 'outer') => startingBackChannel(id, 'started');
add(
  {
    id: 'pull: a journey that starts another one by a back channel node, it is named',
    args: ['pull', 'journeys', 'alpha', '-i', 'outer'],
    world: { alpha: realmOf([STARTS(), leaf('started')]) },
  },
  {
    id: 'pull: a journey that starts another one by a back channel node, the other is not on the tenant',
    args: ['pull', 'journeys', 'alpha', '-i', 'outer'],
    world: { alpha: realmOf([STARTS()]) },
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// push: the files of a pull, read from the working directory
// ---------------------------------------------------------------------------------------------------------------------------

/** The files that a pull writes for a journey of the helper `evaluating` and the like: the tree, its nodes, the inner nodes of its page nodes. */
function filesOfJourney(journey, realm = 'alpha') {
  const id = journey.tree._id;
  const base = `realms/${realm}/journeys/${id}`;
  const files = { [`${base}/${id}.json`]: json(journey.tree) };
  const byId = new Map(journey.nodes.map((node) => [node._id, node]));
  const innerIds = new Set();
  for (const node of journey.nodes) {
    if (node._type._id === 'PageNode' || node._type._id === 'CustomPageNode') {
      for (const entry of node.nodes ?? []) innerIds.add(entry._id);
    }
  }
  const nameOf = (node) =>
    `${journey.tree.nodes[node._id]?.displayName ?? node._type.name} - ${node._id}`;
  for (const node of journey.nodes) {
    if (innerIds.has(node._id)) continue;
    files[`${base}/nodes/${nameOf(node)}.json`] = json(node);
    if (node._type._id === 'PageNode' || node._type._id === 'CustomPageNode') {
      for (const entry of node.nodes ?? []) {
        const inner = byId.get(entry._id);
        if (inner) {
          files[
            `${base}/nodes/${nameOf(node)}/${entry.displayName ?? inner._type.name} - ${inner._id}.json`
          ] = json(inner);
        }
      }
    }
  }
  return files;
}
/** The journey `ProgressiveProfile` with a scripted node inside its page node. */
function pageWithDevice() {
  const journey = clone(PROFILE);
  journey.nodes.push(deviceMatch(DEVICE_USED, NEXT_GEN_SCRIPT, true));
  const page = journey.nodes.find((node) => node._id === PAGE_NODE._id);
  page.nodes.push({
    _id: DEVICE_USED,
    nodeType: 'DeviceMatchNode',
    nodeVersion: '1.0',
    displayName: 'Device Match',
  });
  return journey;
}

const INNER_FILES = fixtureFiles('alpha', [
  'journeys/ConfigManagerPushInnerTest/',
]);
const TEST_FILES = fixtureFiles('alpha', ['journeys/ConfigManagerPushTest/']);
const PROFILE_FILES = fixtureFiles('alpha', ['journeys/ProgressiveProfile/']);
const SCRIPT_FILES = fixtureFiles('alpha', ['scripts/']);
const AMSTER_FILES = fixtureFiles('root', ['journeys/amsterService/'], 'bravo');
const AMSTER_ALPHA = fixtureFiles('root', ['journeys/amsterService/'], 'alpha');
const LDAP_FILES = fixtureFiles('root', ['journeys/ldapService/'], 'alpha');
const AMSTER_TREE = 'realms/alpha/journeys/amsterService/amsterService.json';
const AMSTER_NODE = `realms/alpha/journeys/amsterService/nodes/Amster Jwt Decision Node - ${AMSTER().nodes[0]._id}.json`;
const INNER_TREE =
  'realms/alpha/journeys/ConfigManagerPushInnerTest/ConfigManagerPushInnerTest.json';
const TEST_TREE =
  'realms/alpha/journeys/ConfigManagerPushTest/ConfigManagerPushTest.json';
const GROOVY_FILE = `realms/alpha/scripts/scripts-config/${GROOVY_SCRIPT}.json`;
const DEBUG_FILE = `realms/alpha/scripts/scripts-config/${DEBUG_SCRIPT}.json`;
const NEXT_GEN_FILE = `realms/alpha/scripts/scripts-config/${NEXT_GEN_SCRIPT}.json`;
const NEXT_GEN_TEXT =
  'realms/alpha/scripts/scripts-content/SCRIPTED_DECISION_NODE/Test Next Gen.js';
const INNER_NODE_FILE = (name) =>
  Object.keys(INNER_FILES).find((file) => file.includes(`/nodes/${name} - `));

/** The files of a journey and its scripts, the one that the rows push when they push one realm. */
const alphaFiles = () => ({ ...INNER_FILES, ...TEST_FILES, ...SCRIPT_FILES });
const everyFile = () => ({ ...alphaFiles(), ...AMSTER_FILES });

/** Files with the content of one of them changed (`change` gets the parsed JSON) or replaced by a text. */
const edited = (files, file, change) => ({
  ...files,
  [file]:
    typeof change === 'function'
      ? json(change(JSON.parse(files[file])))
      : change,
});
const without = (files, ...names) =>
  Object.fromEntries(
    Object.entries(files).filter(([file]) => !names.includes(file))
  );

/** The tenant of a push: realms that hold nothing yet, or hold what a row names. */
const bare = () => ({ alpha: realmOf([], []), bravo: realmOf([]) });
const holding = (alpha = [], bravo = [], scripts = []) => ({
  alpha: realmOf(alpha, scripts),
  bravo: realmOf(bravo),
});

add(
  {
    id: 'push: every realm',
    args: ['push', 'journeys'],
    files: everyFile(),
    world: bare(),
  },
  {
    id: 'push: every realm, --no-deps',
    args: ['push', 'journeys', '--no-deps'],
    files: everyFile(),
    world: holding([PUSH_INNER]),
  },
  {
    id: 'push: one realm',
    args: ['push', 'journeys', 'alpha'],
    files: everyFile(),
    world: bare(),
  },
  {
    id: 'push: one realm named as a path',
    args: ['push', 'journeys', '/alpha'],
    files: everyFile(),
    world: bare(),
  },
  {
    id: 'push: one realm, --no-deps, the tenant holds the inner journey',
    args: ['push', 'journeys', 'alpha', '--no-deps'],
    files: alphaFiles(),
    world: holding([PUSH_INNER]),
  },
  {
    id: 'push: one realm, --no-deps, the tenant does not hold the inner journey',
    args: ['push', 'journeys', 'alpha', '--no-deps'],
    files: alphaFiles(),
    world: bare(),
  },
  {
    id: 'push: one realm, --no-validate',
    args: ['push', 'journeys', 'alpha', '--no-validate'],
    files: alphaFiles(),
    world: bare(),
  },
  {
    id: 'push: one realm, --allow-failures',
    args: ['push', 'journeys', 'alpha', '--allow-failures'],
    files: alphaFiles(),
    world: bare(),
  },
  {
    id: 'push: the tenant holds the journeys already',
    args: ['push', 'journeys', 'alpha'],
    files: alphaFiles(),
    world: holding([PUSH_INNER, PUSH_TEST], [], alphaScripts()),
  },
  {
    id: 'push: a journey by its id, the realm is named',
    args: ['push', 'journeys', 'bravo', '-i', 'amsterService'],
    files: everyFile(),
    world: bare(),
  },
  {
    id: 'push: a journey by the option of the long form',
    args: ['push', 'journeys', 'bravo', '--journey-id', 'amsterService'],
    files: everyFile(),
    world: bare(),
  },
  {
    id: 'push: a journey by its name',
    args: ['push', 'journeys', 'bravo', '-n', 'amsterService'],
    files: everyFile(),
    world: bare(),
  },
  {
    id: 'push: a journey that needs an inner journey, by its id',
    args: ['push', 'journeys', 'alpha', '-i', 'ConfigManagerPushTest'],
    files: alphaFiles(),
    world: bare(),
  },
  {
    id: 'push: a journey that needs an inner journey, --no-deps, the tenant does not hold it',
    args: [
      'push',
      'journeys',
      'alpha',
      '-i',
      'ConfigManagerPushTest',
      '--no-deps',
    ],
    files: alphaFiles(),
    world: bare(),
  },
  {
    id: 'push: a journey that needs an inner journey, --no-deps, the tenant holds it',
    args: [
      'push',
      'journeys',
      'alpha',
      '-i',
      'ConfigManagerPushTest',
      '--no-deps',
    ],
    files: alphaFiles(),
    world: holding([PUSH_INNER]),
  },
  {
    id: 'push: a journey that is an inner journey, by its id',
    args: ['push', 'journeys', 'alpha', '-i', 'ConfigManagerPushInnerTest'],
    files: alphaFiles(),
    world: bare(),
  },
  {
    id: 'push: a journey that needs scripts, --no-deps',
    args: [
      'push',
      'journeys',
      'alpha',
      '-i',
      'ConfigManagerPushInnerTest',
      '--no-deps',
    ],
    files: alphaFiles(),
    world: bare(),
  },
  {
    id: 'push: a journey by its id, the realm is not named, one realm has it',
    args: ['push', 'journeys', '-i', 'amsterService'],
    files: everyFile(),
    world: bare(),
  },
  {
    id: 'push: a journey by its id, the realm is not named, both realms have it',
    args: ['push', 'journeys', '-i', 'amsterService'],
    files: { ...everyFile(), ...AMSTER_ALPHA },
    world: bare(),
  },
  {
    id: 'push: a journey by its id that no realm has',
    args: ['push', 'journeys', '-i', 'nothing'],
    files: everyFile(),
    world: bare(),
  },
  {
    id: 'push: a journey by its id that the realm named has no folder for',
    args: ['push', 'journeys', 'alpha', '-i', 'amsterService'],
    files: everyFile(),
    world: bare(),
  },
  {
    id: 'push: a journey by its id, a file next to it cannot be read',
    args: ['push', 'journeys', 'bravo', '-i', 'amsterService'],
    files: {
      ...everyFile(),
      'realms/bravo/journeys/Broken/Broken.json': '{ not json',
    },
    world: bare(),
  },
  // a named push without a realm: what cannot be used in a realm that does not hold the journey is a warning, as in the realm that does
  {
    id: 'push: a journey by its id, the realm is not named, a file of another realm is not JSON',
    args: ['push', 'journeys', '-i', 'amsterService'],
    files: {
      ...everyFile(),
      'realms/alpha/journeys/Broken/Broken.json': '{ not json',
    },
    world: bare(),
  },
  {
    id: 'push: a journey by its id, the realm is not named, the tree of another journey of another realm holds a placeholder',
    args: ['push', 'journeys', '-i', 'amsterService'],
    files: edited(everyFile(), INNER_TREE, (tree) => ({
      ...tree,
      description: '${y}',
    })),
    world: bare(),
  },
  {
    // the realm folder `alphabeta` is another realm than `alpha`, whatever its name starts with
    id: 'push: a journey by its id, the realm is not named, a file in a realm whose name starts with the name of the realm that holds it is not JSON',
    args: ['push', 'journeys', '-i', 'amsterService'],
    files: {
      ...AMSTER_ALPHA,
      'realms/alphabeta/journeys/Broken/Broken.json': '{ not json',
    },
    world: bare(),
  },
  {
    id: 'push: a journey by its id, the realm is not named, the tree of another journey of another realm has no id',
    args: ['push', 'journeys', '-i', 'amsterService'],
    files: edited(everyFile(), INNER_TREE, ({ _id, ...tree }) => tree),
    world: bare(),
  },
  {
    id: 'push: a journey by its id, the realm is not named, a node of another journey of another realm is not JSON',
    args: ['push', 'journeys', '-i', 'amsterService'],
    files: edited(everyFile(), INNER_NODE_FILE('Debug'), '{ not json'),
    world: bare(),
  },
  {
    id: 'push: a journey by its id, the realm is not named, both realms have it, a node of the copy in one realm is not JSON',
    args: ['push', 'journeys', '-i', 'amsterService'],
    files: { ...everyFile(), ...AMSTER_ALPHA, [AMSTER_NODE]: '{ not json' },
    world: bare(),
  },
  {
    id: 'push: a journey by its id, the realm is not named, both realms have it, the tree of the copy in one realm is not JSON',
    args: ['push', 'journeys', '-i', 'amsterService'],
    files: { ...everyFile(), ...AMSTER_ALPHA, [AMSTER_TREE]: '{ not json' },
    world: bare(),
  },
  {
    id: 'push: a journey by its id that no realm has, the realm is not named, a file of a realm cannot be read',
    args: ['push', 'journeys', '-i', 'nothing'],
    files: {
      ...everyFile(),
      'realms/alpha/journeys/Broken/Broken.json': '{ not json',
    },
    world: bare(),
  },
  {
    id: 'push: a journey by its id that no folder holds, a file cannot be read',
    args: ['push', 'journeys', 'bravo', '-i', 'nothing'],
    files: {
      ...everyFile(),
      'realms/bravo/journeys/Broken/Broken.json': '{ not json',
    },
    world: bare(),
  }
);

// realms and folders ----------------------------------------------------------------------------------------------------------------
add(
  {
    id: 'push: no folder of realms',
    args: ['push', 'journeys'],
    world: bare(),
  },
  {
    id: 'push: no folder of realms, in colour',
    args: ['push', 'journeys'],
    world: bare(),
    color: true,
  },
  {
    id: 'push: no folder of realms, a realm is named',
    args: ['push', 'journeys', 'alpha'],
    world: bare(),
  },
  {
    id: 'push: no folder of realms, a journey is named',
    args: ['push', 'journeys', 'alpha', '-i', 'amsterService'],
    world: bare(),
  },
  {
    id: 'push: the folder of realms is empty',
    args: ['push', 'journeys'],
    dirs: ['realms'],
    world: bare(),
  },
  {
    id: 'push: a realm has no folder of journeys',
    args: ['push', 'journeys'],
    dirs: ['realms/alpha'],
    world: bare(),
  },
  {
    id: 'push: the folder of journeys is empty',
    args: ['push', 'journeys'],
    dirs: ['realms/alpha/journeys'],
    world: bare(),
  },
  {
    id: 'push: a realm that is named has no folder of journeys',
    args: ['push', 'journeys', 'bravo'],
    files: alphaFiles(),
    world: bare(),
  },
  {
    id: 'push: a realm that is named has no folder of journeys, a journey is named',
    args: ['push', 'journeys', 'bravo', '-i', 'ConfigManagerPushTest'],
    files: alphaFiles(),
    world: bare(),
  },
  {
    id: 'push: the root realm of a Cloud tenant has a folder',
    args: ['push', 'journeys'],
    files: {
      ...AMSTER_FILES,
      ...fixtureFiles('root', ['journeys/Login/'], 'root'),
    },
    world: { ...bare(), '/': realmOf([]) },
  },
  {
    id: 'push: the root realm of a Cloud tenant is named',
    args: ['push', 'journeys', '/'],
    files: fixtureFiles('root', ['journeys/Login/'], 'root'),
    world: { ...bare(), '/': realmOf([]) },
  },
  {
    id: 'push: a realm that the tenant does not have',
    args: ['push', 'journeys'],
    files: {
      ...AMSTER_FILES,
      ...fixtureFiles('root', ['journeys/amsterService/'], 'charlie'),
    },
    world: bare(),
  },
  {
    id: 'push: a file among the realms, a file among the journeys',
    args: ['push', 'journeys'],
    files: {
      ...AMSTER_FILES,
      'realms/notes.txt': 'keep\n',
      'realms/bravo/journeys/notes.txt': 'keep\n',
    },
    world: bare(),
  },
  {
    id: 'push, ForgeOps: the root realm has a folder',
    args: ['push', 'journeys'],
    deploy: 'forgeops',
    files: {
      ...AMSTER_FILES,
      ...fixtureFiles('root', ['journeys/ldapService/'], 'root'),
    },
    world: { ...bare(), '/': realmOf([]) },
  },
  {
    id: 'push, ForgeOps: the root realm is named',
    args: ['push', 'journeys', '/'],
    deploy: 'forgeops',
    files: {
      ...AMSTER_FILES,
      ...fixtureFiles('root', ['journeys/ldapService/'], 'root'),
    },
    world: { ...bare(), '/': realmOf([]) },
  },
  {
    id: 'push, ForgeOps: a journey is named in the root realm',
    args: ['push', 'journeys', '-i', 'ldapService'],
    deploy: 'forgeops',
    files: {
      ...AMSTER_FILES,
      ...fixtureFiles('root', ['journeys/ldapService/'], 'root'),
    },
    world: { ...bare(), '/': realmOf([]) },
  },
  {
    id: 'push, ForgeOps: a realm below the root realm',
    args: ['push', 'journeys', '/parent/child'],
    deploy: 'forgeops',
    files: fixtureFiles('root', ['journeys/ldapService/'], 'parent/child'),
    world: { ...bare(), '/': realmOf([]), 'path:parent/child': realmOf([]) },
  },
  {
    id: 'push, Classic: the root realm has a folder',
    args: ['push', 'journeys'],
    deploy: 'classic',
    files: {
      ...AMSTER_FILES,
      ...fixtureFiles('root', ['journeys/ldapService/'], 'root'),
    },
    world: { ...bare(), '/': realmOf([]) },
  },
  {
    id: 'push, Classic: a journey that needs an inner journey',
    args: ['push', 'journeys', 'alpha', '-i', 'ConfigManagerPushTest'],
    deploy: 'classic',
    files: alphaFiles(),
    world: { ...bare(), '/': realmOf([]) },
  }
);

// files that cannot be used -----------------------------------------------------------------------------------------------------------
const DEBUG_NODE = INNER_NODE_FILE('Debug');
const PAGE_FILE = Object.keys(PROFILE_FILES).find((file) =>
  /nodes\/Page Node - [^/]*\.json$/.test(file)
);
const PAGE_INNER_FILE = Object.keys(PROFILE_FILES).find((file) =>
  /Attribute Collector/.test(file)
);
const amster = () => ({ ...AMSTER_ALPHA });
const pushOne = (files, args = [], extra = {}) => ({
  args: ['push', 'journeys', 'alpha', ...args],
  files,
  world: bare(),
  ...extra,
});
add(
  {
    id: 'push: the file of a journey is not JSON',
    ...pushOne(edited(alphaFiles(), INNER_TREE, '{ not json')),
  },
  {
    id: 'push: the file of a journey is not JSON, --allow-failures',
    ...pushOne(edited(alphaFiles(), INNER_TREE, '{ not json'), [
      '--allow-failures',
    ]),
  },
  {
    id: 'push: the file of a journey is empty',
    ...pushOne(edited(alphaFiles(), INNER_TREE, '')),
  },
  {
    id: 'push: the file of a node is not JSON',
    ...pushOne(edited(alphaFiles(), DEBUG_NODE, '{ not json')),
  },
  {
    id: 'push: the file of an inner node of a page node is not JSON',
    ...pushOne(edited(PROFILE_FILES, PAGE_INNER_FILE, '{ not json')),
  },
  {
    id: 'push: the file of a script is not JSON',
    ...pushOne(edited(alphaFiles(), DEBUG_FILE, '{ not json')),
  },
  {
    id: 'push: the file of a script is not JSON, --no-deps',
    ...pushOne(edited(alphaFiles(), DEBUG_FILE, '{ not json'), ['--no-deps']),
  },
  {
    id: 'push: the file of a journey cannot be read',
    ...pushOne(alphaFiles(), [], { chmod: { [INNER_TREE]: 0o000 } }),
  },
  {
    id: 'push: the file of a node cannot be read',
    ...pushOne(alphaFiles(), [], { chmod: { [DEBUG_NODE]: 0o000 } }),
  },
  {
    id: 'push: the file of a script cannot be read',
    ...pushOne(alphaFiles(), [], { chmod: { [DEBUG_FILE]: 0o000 } }),
  },
  {
    id: 'push: the content of a script cannot be read',
    ...pushOne(alphaFiles(), [], { chmod: { [NEXT_GEN_TEXT]: 0o000 } }),
  },
  {
    id: 'push: the file of a journey is a link to a file outside the tree',
    ...pushOne(without(alphaFiles(), AMSTER_TREE), [], {
      outside: { 'outside.json': JSON.stringify(AMSTER().tree) },
      links: { [AMSTER_TREE]: 'outside.json' },
    }),
  },
  {
    id: 'push: the folder of a journey is a link to a folder outside the tree',
    ...pushOne({}, [], {
      outside: {
        'outside-journey/amsterService.json': JSON.stringify(AMSTER().tree),
      },
      links: { 'realms/alpha/journeys/amsterService': 'outside-journey' },
    }),
  },
  {
    id: 'push: the folder of the nodes is a link to a folder outside the tree',
    ...pushOne({ [AMSTER_TREE]: amster()[AMSTER_TREE] }, [], {
      outside: { 'outside-nodes/node.json': JSON.stringify(AMSTER().nodes[0]) },
      links: { 'realms/alpha/journeys/amsterService/nodes': 'outside-nodes' },
    }),
  },
  {
    id: 'push: the folder of a realm is a link to a folder outside the tree, another realm is pushed',
    args: ['push', 'journeys'],
    files: alphaFiles(),
    world: bare(),
    outside: {
      'outside-realm/journeys/amsterService/amsterService.json': JSON.stringify(
        AMSTER().tree
      ),
    },
    links: { 'realms/bravo': 'outside-realm' },
  },
  {
    id: 'push: the folder of the realm that is named is a link to a folder outside the tree',
    args: ['push', 'journeys', 'bravo'],
    files: {},
    world: bare(),
    outside: {
      'outside-realm/journeys/amsterService/amsterService.json': JSON.stringify(
        AMSTER().tree
      ),
    },
    links: { 'realms/bravo': 'outside-realm' },
  },
  {
    id: 'push: a journey has no folder of nodes',
    ...pushOne(without(amster(), AMSTER_NODE)),
  },
  {
    id: 'push: the folder of the nodes holds a file that is not JSON and a folder with nothing in it',
    ...pushOne(
      {
        ...amster(),
        'realms/alpha/journeys/amsterService/nodes/notes.txt': 'keep\n',
      },
      [],
      {
        dirs: ['realms/alpha/journeys/amsterService/nodes/empty'],
      }
    ),
  },
  {
    id: 'push: the folder of a page node holds a file that is not JSON and a folder with nothing in it',
    ...pushOne(
      {
        ...PROFILE_FILES,
        [`${PAGE_FILE.replace(/\.json$/, '')}/notes.txt`]: 'keep\n',
      },
      [],
      { dirs: [`${PAGE_FILE.replace(/\.json$/, '')}/empty`] }
    ),
  },
  {
    id: 'push: a folder of journeys holds a folder with no file of the journey',
    ...pushOne({
      ...amster(),
      'realms/alpha/journeys/Empty/notes.txt': 'keep\n',
    }),
  }
);

// the id of the journey, the id of its nodes -------------------------------------------------------------------------------------------
const idOf = (id) => (tree) => ({ ...tree, _id: id });
add(
  {
    id: 'push: the file of a journey holds another id than the folder',
    ...pushOne(edited(amster(), AMSTER_TREE, idOf('other'))),
  },
  {
    id: 'push: the file of a journey holds another id than the folder, its folder is named',
    ...pushOne(edited(amster(), AMSTER_TREE, idOf('other')), [
      '-i',
      'amsterService',
    ]),
  },
  {
    id: 'push: the file of a journey holds another id than the folder, its id is named',
    ...pushOne(edited(amster(), AMSTER_TREE, idOf('other')), ['-i', 'other']),
  },
  {
    id: 'push: two folders of journeys hold one id',
    ...pushOne({
      ...amster(),
      ...Object.fromEntries(
        Object.entries(amster()).map(([file, text]) => [
          file.replaceAll('amsterService', 'copy'),
          file.endsWith('amsterService.json')
            ? json({ ...JSON.parse(text), description: 'the copy' })
            : text,
        ])
      ),
    }),
  },
  {
    id: 'push: the file of a journey holds no id',
    ...pushOne(edited(amster(), AMSTER_TREE, ({ _id, ...rest }) => rest)),
  },
  {
    id: 'push: the file of a journey holds an empty id',
    ...pushOne(edited(amster(), AMSTER_TREE, idOf(''))),
  },
  {
    id: 'push: the file of a journey holds a number for its id',
    ...pushOne(edited(amster(), AMSTER_TREE, idOf(7))),
  },
  {
    id: 'push: the file of a journey holds an id that is a path',
    ...pushOne(edited(amster(), AMSTER_TREE, idOf('a/b'))),
  },
  {
    id: 'push: the file of a journey holds an id that is two dots',
    ...pushOne(edited(amster(), AMSTER_TREE, idOf('..'))),
  },
  {
    id: 'push: the file of a journey holds an id with a percent sign',
    ...pushOne(edited(amster(), AMSTER_TREE, idOf('a%2Fb'))),
  },
  {
    id: 'push: the file of a journey holds an id with a placeholder',
    ...pushOne(edited(amster(), AMSTER_TREE, idOf('${x}'))),
  },
  {
    id: 'push: the file of a journey holds an id with a control character',
    ...pushOne(edited(amster(), AMSTER_TREE, idOf('a\u001b[31mb'))),
  },
  {
    id: 'push: the file of a journey holds a long id',
    ...pushOne(edited(amster(), AMSTER_TREE, idOf('J'.repeat(300)))),
  },
  {
    id: 'push: the file of a journey holds the id __proto__',
    ...pushOne(edited(amster(), AMSTER_TREE, idOf('__proto__'))),
  },
  {
    id: 'push: the file of a journey holds the id constructor',
    ...pushOne(edited(amster(), AMSTER_TREE, idOf('constructor'))),
  },
  {
    id: 'push: a journey is named __proto__',
    ...pushOne(edited(amster(), AMSTER_TREE, idOf('__proto__')), [
      '-i',
      '__proto__',
    ]),
  },
  {
    id: 'push: a journey is named by a path',
    ...pushOne(amster(), ['-i', '../decoy']),
  },
  {
    id: 'push: a journey is named by two dots',
    ...pushOne(amster(), ['-i', '..']),
  },
  {
    id: 'push: a journey is named by one dot',
    ...pushOne(amster(), ['-i', '.']),
  },
  {
    id: 'push: a journey is named a/b, a folder holds it as a%2Fb',
    ...pushOne(
      Object.fromEntries(
        Object.entries(amster()).map(([file, text]) => [
          file.replaceAll('amsterService', 'a%2Fb'),
          file.endsWith('amsterService.json')
            ? json({ ...JSON.parse(text), _id: 'a/b' })
            : text,
        ])
      ),
      ['-i', 'a/b']
    ),
  },
  {
    id: 'push: the realm is given as alpha',
    args: ['push', 'journeys', 'alpha'],
    files: amster(),
    world: bare(),
  },
  {
    id: 'push: the realm is given as /alpha',
    args: ['push', 'journeys', '/alpha'],
    files: amster(),
    world: bare(),
  },
  {
    id: 'push: the realm is given as alpha/',
    args: ['push', 'journeys', 'alpha/'],
    files: amster(),
    world: bare(),
  },
  {
    id: 'push: the realm is given as alpha//',
    args: ['push', 'journeys', 'alpha//'],
    files: amster(),
    world: bare(),
  },
  {
    id: 'push: the file of a node holds no id',
    ...pushOne(edited(amster(), AMSTER_NODE, ({ _id, ...rest }) => rest)),
  },
  {
    id: 'push: the file of a node holds the same id as another node',
    ...pushOne({
      ...INNER_FILES,
      [DEBUG_NODE]: INNER_FILES[INNER_NODE_FILE('Test Groovy')],
    }),
  },
  {
    id: 'push: the file of a node holds no type',
    ...pushOne(edited(amster(), AMSTER_NODE, ({ _type, ...rest }) => rest)),
  },
  {
    id: 'push: the file of a node holds an id that is a path',
    ...pushOne(
      edited(amster(), AMSTER_NODE, (node) => ({ ...node, _id: '../x' }))
    ),
  },
  {
    id: 'push: the file of a node names its journey',
    ...pushOne(
      edited(amster(), AMSTER_NODE, (node) => ({
        ...node,
        tree: 'amsterService',
      }))
    ),
  },
  {
    id: 'push: the nodes of a journey are in the folder of another journey',
    ...pushOne({
      ...without(amster(), AMSTER_NODE),
      'realms/alpha/journeys/amsterService/nodes/Moved.json':
        amster()[AMSTER_NODE],
    }),
  },
  {
    id: 'push: a journey is named journeys, another one nodes',
    ...pushOne({
      ...Object.fromEntries(
        Object.entries(amster()).map(([file, text]) => [
          file.replace(/amsterService/g, 'journeys'),
          file.endsWith('amsterService.json')
            ? json({ ...JSON.parse(text), _id: 'journeys' })
            : text,
        ])
      ),
      ...Object.fromEntries(
        Object.entries(LDAP_FILES).map(([file, text]) => [
          file.replace(/ldapService/g, 'nodes'),
          file.endsWith('ldapService.json')
            ? json({ ...JSON.parse(text), _id: 'nodes' })
            : text,
        ])
      ),
    }),
  }
);

// scripts that a journey needs ---------------------------------------------------------------------------------------------------------
const ESV_TEXT = 'var x = "&{esv.zion.secret}";\n';
const ESV_HELD = { secrets: ['esv-zion-secret'], variables: [] };
const ESV_NOT_HELD = { secrets: [], variables: [] };
const innerFilesWith = (text) => ({ ...alphaFiles(), [NEXT_GEN_TEXT]: text });
const scriptReference = (file) => (script) => ({ ...script, script: { file } });
add(
  {
    id: 'push: the file of a script is missing',
    ...pushOne(without(alphaFiles(), GROOVY_FILE)),
  },
  {
    id: 'push: the file of a script is missing, --no-deps',
    ...pushOne(without(alphaFiles(), GROOVY_FILE), ['--no-deps']),
  },
  {
    id: 'push: the file of a script is missing, the journey is named',
    ...pushOne(without(alphaFiles(), GROOVY_FILE), [
      '-i',
      'ConfigManagerPushInnerTest',
    ]),
  },
  {
    id: 'push: the file of a script is missing, a journey that does not need it is named',
    ...pushOne({ ...without(alphaFiles(), GROOVY_FILE), ...amster() }, [
      '-i',
      'amsterService',
    ]),
  },
  {
    id: 'push: the content of a script is missing',
    ...pushOne(without(alphaFiles(), NEXT_GEN_TEXT)),
  },
  {
    id: 'push: the content of a script is missing, --no-deps',
    ...pushOne(without(alphaFiles(), NEXT_GEN_TEXT), ['--no-deps']),
  },
  {
    id: 'push: the content of a script is empty',
    ...pushOne({ ...alphaFiles(), [NEXT_GEN_TEXT]: '' }),
  },
  {
    id: 'push: the content of a script holds several lines',
    ...pushOne({
      ...alphaFiles(),
      [NEXT_GEN_TEXT]: 'var a = 1;\n\nvar b = 2;\r\nvar c = 3;',
    }),
  },
  {
    id: 'push: the file of a script names a content file above the folder of scripts',
    ...pushOne(
      edited(
        alphaFiles(),
        NEXT_GEN_FILE,
        scriptReference('../../../outside.js')
      ),
      [],
      {
        outside: { 'outside.js': 'var outside = 1;\n' },
        links: {},
      }
    ),
  },
  {
    id: 'push: the file of a script names a content file by an absolute path',
    ...pushOne(
      edited(
        alphaFiles(),
        NEXT_GEN_FILE,
        scriptReference('/nowhere/outside.js')
      )
    ),
  },
  {
    id: 'push: the file of a script names a content file with a drive letter',
    ...pushOne(
      edited(
        alphaFiles(),
        NEXT_GEN_FILE,
        scriptReference('C:\\nowhere\\outside.js')
      )
    ),
  },
  {
    id: 'push: the file of a script names an empty content file',
    ...pushOne(edited(alphaFiles(), NEXT_GEN_FILE, scriptReference(''))),
  },
  {
    id: 'push: the file of a script holds its text',
    ...pushOne(
      edited(alphaFiles(), NEXT_GEN_FILE, (script) => ({
        ...script,
        script: ['var inline = 1;', 'outcome = "true";'],
      }))
    ),
  },
  {
    id: 'push: the content file of a script is a link to a file outside the tree',
    ...pushOne(without(alphaFiles(), NEXT_GEN_TEXT), [], {
      outside: { 'outside.js': 'var outside = 1;\n' },
      links: { [NEXT_GEN_TEXT]: 'outside.js' },
    }),
  },
  {
    id: 'push: the tenant holds the script already, with other text',
    ...pushOne(alphaFiles(), [], {
      world: holding(
        [],
        [],
        alphaScripts().map((script) => ({ ...script, text: 'var old = 1;\n' }))
      ),
    }),
  },
  {
    id: 'push: two nodes name one script',
    ...pushOne(
      {
        ...alphaFiles(),
        ...filesOfJourney(
          withNode(
            PUSH_INNER,
            SCRIPTED_NODE_ID,
            'aaaaaaaa-0000-4000-8000-000000000001',
            {}
          )
        ),
      },
      ['-i', 'ConfigManagerPushInnerTest']
    ),
  },
  {
    id: 'push: the script of a node is a default script',
    ...pushOne(
      edited(alphaFiles(), DEBUG_FILE, (script) => defaultScript(script))
    ),
  },
  {
    id: 'push: the script of a node is a default script, the journey is named',
    ...pushOne(
      edited(alphaFiles(), DEBUG_FILE, (script) => defaultScript(script)),
      ['-i', 'ConfigManagerPushInnerTest']
    ),
  },
  {
    id: 'push: a node that has no script, and a node that uses none',
    ...pushOne(
      {
        ...alphaFiles(),
        ...filesOfJourney(
          editNode(withDevices(), SCRIPTED_NODE_ID, { script: '[Empty]' })
        ),
      },
      ['-i', 'ConfigManagerPushInnerTest']
    ),
  },
  {
    id: 'push: a scripted node inside a page node',
    ...pushOne({ ...SCRIPT_FILES, ...filesOfJourney(pageWithDevice()) }, [
      '-i',
      'ProgressiveProfile',
    ]),
  },
  {
    id: 'push: a page node with its inner nodes',
    ...pushOne(PROFILE_FILES),
  },
  {
    id: 'push: a custom page node with its inner nodes',
    ...pushOne(filesOfJourney(customPage(PROFILE))),
  },
  {
    id: 'push: a journey that names a back channel',
    ...pushOne(
      {
        ...filesOfJourney(exportedJourney('RecognizeFrontChannel')),
        ...filesOfJourney(exportedJourney('iExistingSession')),
      },
      ['--no-deps']
    ),
  }
);

// placeholders for ESVs --------------------------------------------------------------------------------------------------------------
const esvIn = (file, text = ESV_TEXT) => ({ ...alphaFiles(), [file]: text });
add(
  {
    id: 'push: script text names an ESV that the tenant does not hold',
    ...pushOne(innerFilesWith(ESV_TEXT), [], { fake: ESV_NOT_HELD }),
  },
  {
    id: 'push: script text names an ESV that the tenant does not hold, --allow-failures',
    ...pushOne(innerFilesWith(ESV_TEXT), ['--allow-failures'], {
      fake: ESV_NOT_HELD,
    }),
  },
  {
    id: 'push: script text names an ESV that the tenant holds',
    ...pushOne(innerFilesWith(ESV_TEXT), [], { fake: ESV_HELD }),
  },
  {
    id: 'push: script text names an ESV that the tenant does not hold, --allow-unresolved-esv',
    ...pushOne(innerFilesWith(ESV_TEXT), ['--allow-unresolved-esv'], {
      fake: ESV_NOT_HELD,
    }),
  },
  {
    id: 'push: script text names an ESV, the tenant cannot list its ESVs',
    ...pushOne(innerFilesWith(ESV_TEXT), [], {
      fake: { ...ESV_HELD, ...failing(GET('/environment/secrets')) },
    }),
  },
  {
    id: 'push: script text names an ESV in a comment',
    ...pushOne(innerFilesWith('// &{esv.zion.secret}\nvar x = 1;\n'), [], {
      fake: ESV_NOT_HELD,
    }),
  },
  {
    id: 'push: script text names an ESV that the tenant does not hold, --no-deps',
    ...pushOne(innerFilesWith(ESV_TEXT), ['--no-deps'], { fake: ESV_NOT_HELD }),
  },
  {
    id: 'push: script text names an ESV, the journey that needs it is named',
    ...pushOne(innerFilesWith(ESV_TEXT), ['-i', 'ConfigManagerPushTest'], {
      fake: ESV_NOT_HELD,
    }),
  },
  {
    id: 'push: script text names a variable that the tenant does not hold',
    ...pushOne(innerFilesWith('var x = "&{esv.zion.url}";\n'), [], {
      fake: ESV_NOT_HELD,
    }),
  },
  {
    id: 'push: script text names an ESV, the tenant is not a cloud tenant',
    ...pushOne(innerFilesWith(ESV_TEXT), [], { deploy: 'forgeops' }),
  },
  {
    id: 'push: the description of a script names an ESV',
    ...pushOne(
      edited(alphaFiles(), DEBUG_FILE, (script) => ({
        ...script,
        description: 'see &{esv.zion.secret}',
      })),
      [],
      { fake: ESV_NOT_HELD }
    ),
  },
  {
    id: 'push: a node names an ESV that the tenant does not hold',
    ...pushOne(
      edited(amster(), AMSTER_NODE, (node) => ({
        ...node,
        note: '&{esv.zion.secret}',
      })),
      [],
      { fake: ESV_NOT_HELD }
    ),
  },
  {
    id: 'push: an inner node of a page node names an ESV that the tenant does not hold',
    ...pushOne(
      edited(PROFILE_FILES, PAGE_INNER_FILE, (node) => ({
        ...node,
        note: '&{esv.zion.secret}',
      })),
      [],
      { fake: ESV_NOT_HELD }
    ),
  },
  {
    id: 'push: a journey names an ESV that the tenant does not hold',
    ...pushOne(
      edited(amster(), AMSTER_TREE, (tree) => ({
        ...tree,
        description: '&{esv.zion.secret}',
      })),
      [],
      { fake: ESV_NOT_HELD }
    ),
  },
  {
    id: 'push: a node names an ESV that the tenant does not hold, --allow-unresolved-esv',
    ...pushOne(
      edited(amster(), AMSTER_NODE, (node) => ({
        ...node,
        note: '&{esv.zion.secret}',
      })),
      ['--allow-unresolved-esv'],
      { fake: ESV_NOT_HELD }
    ),
  },
  {
    id: 'push: an inner node of a page node names an ESV that the tenant does not hold, --allow-unresolved-esv',
    ...pushOne(
      edited(PROFILE_FILES, PAGE_INNER_FILE, (node) => ({
        ...node,
        note: '&{esv.zion.secret}',
      })),
      ['--allow-unresolved-esv'],
      { fake: ESV_NOT_HELD }
    ),
  },
  {
    id: 'push: a journey names an ESV that the tenant does not hold, --allow-unresolved-esv',
    ...pushOne(
      edited(amster(), AMSTER_TREE, (tree) => ({
        ...tree,
        description: '&{esv.zion.secret}',
      })),
      ['--allow-unresolved-esv'],
      { fake: ESV_NOT_HELD }
    ),
  },
  {
    id: 'push: a value of a node holds a placeholder for a value of the tenant',
    ...pushOne(
      edited(amster(), AMSTER_NODE, (node) => ({ ...node, note: '${HOST}' })),
      [],
      { env: { HOST: 'https://zion.example.com' } }
    ),
  },
  {
    id: 'push: a value of a node holds a placeholder that no value fills',
    ...pushOne(
      edited(amster(), AMSTER_NODE, (node) => ({
        ...node,
        note: '${MISSING_VALUE}',
      }))
    ),
  },
  {
    id: 'push: a value of a node holds an escaped placeholder',
    ...pushOne(
      edited(amster(), AMSTER_NODE, (node) => ({ ...node, note: '\\${HOST}' }))
    ),
  }
);

// inner journeys ---------------------------------------------------------------------------------------------------------------------
const filesOfJourneys = (journeys) =>
  Object.assign({}, ...journeys.map((journey) => filesOfJourney(journey)));
add(
  {
    id: 'push: a diamond of inner journeys, the top is named',
    ...pushOne(filesOfJourneys(diamond()), ['-i', 'top']),
  },
  {
    id: 'push: a diamond of inner journeys, the top is named, --no-deps',
    ...pushOne(filesOfJourneys(diamond()), ['-i', 'top', '--no-deps']),
  },
  {
    id: 'push: a diamond of inner journeys, a journey in the middle is named',
    ...pushOne(filesOfJourneys(diamond()), ['-i', 'left']),
  },
  {
    id: 'push: a diamond of inner journeys, no journey is named',
    ...pushOne(filesOfJourneys(diamond())),
  },
  {
    id: 'push: a diamond of inner journeys, no journey is named, --no-deps',
    ...pushOne(filesOfJourneys(diamond()), ['--no-deps']),
  },
  {
    id: 'push: a circle of inner journeys, no journey is named',
    ...pushOne(filesOfJourneys(circle())),
  },
  {
    id: 'push: a circle of inner journeys, one is named',
    ...pushOne(filesOfJourneys(circle()), ['-i', 'first']),
  },
  {
    id: 'push: a journey that starts another one by a back channel node, it is named',
    ...pushOne(filesOfJourneys([STARTS(), leaf('started')]), ['-i', 'outer']),
  },
  {
    id: 'push: a journey that starts another one by a back channel node, it is named, the tenant holds the other',
    ...pushOne(filesOfJourneys([STARTS(), leaf('started')]), ['-i', 'outer'], {
      world: holding([leaf('started')]),
    }),
  },
  {
    id: 'push: a journey that starts another one by a back channel node, the other has no folder, the tenant holds it',
    ...pushOne(filesOfJourneys([STARTS()]), ['-i', 'outer'], {
      world: holding([leaf('started')]),
    }),
  },
  {
    id: 'push: a journey that starts another one by a back channel node, the other has no folder, the tenant does not hold it',
    ...pushOne(filesOfJourneys([STARTS()]), ['-i', 'outer']),
  },
  {
    id: 'push: a journey that is its own inner journey, it is named',
    ...pushOne(filesOfJourneys([evaluating('self', 'self')]), ['-i', 'self']),
  },
  {
    id: 'push: an inner journey has no folder, the tenant does not hold it',
    ...pushOne(filesOfJourneys([evaluating('outer', 'inner')]), [
      '-i',
      'outer',
    ]),
  },
  {
    // without `-i` the library does not check what a journey needs: the import fails with its own words, and there is no advice
    id: 'push: an inner journey has no folder, the tenant does not hold it, no journey is named',
    ...pushOne(filesOfJourneys([evaluating('outer', 'inner')]), []),
  },
  {
    id: 'push: an inner journey has no folder, the tenant holds it',
    ...pushOne(
      filesOfJourneys([evaluating('outer', 'inner')]),
      ['-i', 'outer'],
      {
        world: holding([leaf('inner')]),
      }
    ),
  },
  {
    id: 'push: an inner journey has no folder, the tenant holds it, no journey is named',
    ...pushOne(filesOfJourneys([evaluating('outer', 'inner')]), [], {
      world: holding([leaf('inner')]),
    }),
  },
  {
    id: 'push: an inner journey has no folder, the tenant holds it, --no-deps',
    ...pushOne(
      filesOfJourneys([evaluating('outer', 'inner')]),
      ['-i', 'outer', '--no-deps'],
      {
        world: holding([leaf('inner')]),
      }
    ),
  },
  {
    id: 'push: an inner journey has a folder of another realm only',
    ...pushOne(
      {
        ...filesOfJourneys([evaluating('outer', 'elsewhere')]),
        ...filesOfJourney(leaf('elsewhere'), 'bravo'),
      },
      ['-i', 'outer']
    ),
  },
  {
    id: 'push: an inner journey has a folder with another name than its id',
    ...pushOne(
      {
        ...filesOfJourneys([evaluating('outer', 'inner')]),
        ...Object.fromEntries(
          Object.entries(filesOfJourney(leaf('inner'))).map(([file, text]) => [
            file
              .replace(
                '/journeys/inner/inner.json',
                '/journeys/Renamed/Renamed.json'
              )
              .replace('/journeys/inner/', '/journeys/Renamed/'),
            text,
          ])
        ),
      },
      ['-i', 'outer']
    ),
  },
  {
    id: 'push: an inner journey node names no journey',
    ...pushOne(
      filesOfJourney(
        (() => {
          const journey = evaluating('dangling', 'x');
          delete journey.nodes[0].tree;
          return journey;
        })()
      ),
      ['-i', 'dangling']
    ),
  },
  {
    id: 'push: an inner journey file is not JSON',
    ...pushOne(
      edited(
        filesOfJourneys([evaluating('outer', 'inner'), leaf('inner')]),
        'realms/alpha/journeys/inner/inner.json',
        '{ not json'
      ),
      ['-i', 'outer']
    ),
  }
);

// journeys that do not validate -------------------------------------------------------------------------------------------------------
const AMSTER_NODE_ID = AMSTER().nodes[0]._id;
const brokenEntry = (tree) => ({
  ...tree,
  entryNodeId: 'ffffffff-0000-4000-8000-000000000000',
});
const brokenConnection = (tree) => {
  const copy = clone(tree);
  const [connection] = Object.keys(copy.nodes[AMSTER_NODE_ID].connections);
  copy.nodes[AMSTER_NODE_ID].connections[connection] =
    'ffffffff-0000-4000-8000-000000000000';
  return copy;
};
const withUnreachableNode = () => ({
  ...amster(),
  ...filesOfJourney(
    plusNode(AMSTER(), deviceMatch(DEVICE_USED, NEXT_GEN_SCRIPT, false))
  ),
});
add(
  {
    id: 'push: a journey whose entry node is not in it',
    ...pushOne(edited(amster(), AMSTER_TREE, brokenEntry)),
  },
  {
    id: 'push: a journey whose entry node is not in it, --no-validate',
    ...pushOne(edited(amster(), AMSTER_TREE, brokenEntry), ['--no-validate']),
  },
  {
    id: 'push: a journey whose entry node is not in it, --allow-failures',
    ...pushOne(edited(amster(), AMSTER_TREE, brokenEntry), [
      '--allow-failures',
    ]),
  },
  {
    id: 'push: a journey whose entry node is not in it, another journey is fine',
    ...pushOne({
      ...edited(amster(), AMSTER_TREE, brokenEntry),
      ...LDAP_FILES,
    }),
  },
  {
    id: 'push: a journey that is an inner journey of another one does not validate',
    ...pushOne({
      ...filesOfJourneys([evaluating('outer', 'inner')]),
      ...edited(
        filesOfJourney(leaf('inner')),
        'realms/alpha/journeys/inner/inner.json',
        brokenEntry
      ),
    }),
  },
  {
    id: 'push: a journey whose connection leads to a node that is not in it',
    ...pushOne(edited(amster(), AMSTER_TREE, brokenConnection)),
  },
  {
    id: 'push: a journey whose connection leads to a node that is not in it, --no-validate',
    ...pushOne(edited(amster(), AMSTER_TREE, brokenConnection), [
      '--no-validate',
    ]),
  },
  {
    id: 'push: a journey that has a node that nothing leads to',
    ...pushOne(withUnreachableNode()),
  },
  {
    id: 'push: a journey that has a node that nothing leads to, --no-validate',
    ...pushOne(withUnreachableNode(), ['--no-validate']),
  },
  {
    id: 'push: a journey that has a node that nothing leads to, the journey is named',
    ...pushOne(withUnreachableNode(), ['-i', 'amsterService']),
  },
  {
    id: 'push: a journey whose node is not in the folder of nodes, --no-validate',
    ...pushOne(without(amster(), AMSTER_NODE), ['--no-validate']),
  }
);

// the tenant refuses what is pushed --------------------------------------------------------------------------------------------------
const PUT_TREE = (id) => PUT(`authenticationtrees/trees/${id}`);
const PUT_NODE = (type) => PUT(`authenticationtrees/nodes/${type}/`);
const refusing = (method, path, status) => ({
  answerRequests: [
    {
      method,
      path,
      status,
      body: { code: status, reason: 'refused', message: 'refused' },
    },
  ],
});
add(
  {
    id: 'push: the tenant fails one journey of two',
    ...pushOne(alphaFiles(), [], {
      fake: failing(PUT_TREE('ConfigManagerPushTest')),
    }),
  },
  {
    id: 'push: the tenant fails the journey that another one needs',
    ...pushOne(alphaFiles(), [], {
      fake: failing(PUT_TREE('ConfigManagerPushInnerTest')),
    }),
  },
  {
    id: 'push: the tenant fails the journey that another one needs, --allow-failures',
    ...pushOne(alphaFiles(), ['--allow-failures'], {
      fake: failing(PUT_TREE('ConfigManagerPushInnerTest')),
    }),
  },
  {
    id: 'push: the tenant fails the journey that is named',
    ...pushOne(alphaFiles(), ['-i', 'ConfigManagerPushTest'], {
      fake: failing(PUT_TREE('ConfigManagerPushTest')),
    }),
  },
  {
    id: 'push: the tenant fails a node',
    ...pushOne(alphaFiles(), [], {
      fake: failing(PUT_NODE('ScriptedDecisionNode')),
    }),
  },
  {
    id: 'push: the tenant fails a node, --verbose',
    ...pushOne(alphaFiles(), ['--verbose'], {
      fake: failing(PUT_NODE('ScriptedDecisionNode')),
    }),
  },
  {
    id: 'push: the tenant fails a script',
    ...pushOne(alphaFiles(), [], {
      fake: failing(PUT(`/scripts/${NEXT_GEN_SCRIPT}`)),
    }),
  },
  {
    id: 'push: the tenant refuses a journey with a status of the client',
    ...pushOne(alphaFiles(), [], {
      fake: refusing('PUT', PUT_TREE('ConfigManagerPushInnerTest').path, 400),
    }),
  },
  {
    id: 'push: the tenant refuses a journey with a status that says the credential is not enough',
    ...pushOne(alphaFiles(), [], {
      fake: refusing('PUT', PUT_TREE('ConfigManagerPushInnerTest').path, 403),
    }),
  },
  {
    id: 'push: the tenant cannot list its journeys',
    ...pushOne(alphaFiles(), [], {
      fake: failing(
        GET(
          '/realms/alpha/realm-config/authentication/authenticationtrees/trees?'
        )
      ),
    }),
  },
  {
    id: 'push: the tenant cannot list its journeys, --allow-failures',
    ...pushOne(alphaFiles(), ['--allow-failures'], {
      fake: failing(
        GET(
          '/realms/alpha/realm-config/authentication/authenticationtrees/trees?'
        )
      ),
    }),
  },
  {
    id: 'push: the tenant cannot list the journeys of one realm of two',
    args: ['push', 'journeys'],
    files: everyFile(),
    world: bare(),
    fake: failing(
      GET(
        '/realms/alpha/realm-config/authentication/authenticationtrees/trees?'
      )
    ),
  },
  {
    id: 'push: the tenant refuses the list of journeys of one realm of two, the credential is not enough',
    args: ['push', 'journeys'],
    files: everyFile(),
    world: bare(),
    fake: refusing(
      'GET',
      '/realms/bravo/realm-config/authentication/authenticationtrees/trees?',
      403
    ),
  },
  {
    id: 'push: one journey of three cannot be read, the others are pushed, nothing is deleted',
    args: ['push', 'journeys'],
    files: {
      ...everyFile(),
      'realms/bravo/journeys/amsterService/amsterService.json': '{ not json',
    },
    world: bare(),
    never: ['^DELETE'],
  }
);

// folders and files of the config folder ----------------------------------------------------------------------------------------------
const renamedFolder = (files, from, to) =>
  Object.fromEntries(
    Object.entries(files).map(([file, text]) => [
      file
        .replaceAll(`/journeys/${from}/`, `/journeys/${to}/`)
        .replace(`/${to}/${from}.json`, `/${to}/${to}.json`),
      text,
    ])
  );
add(
  {
    id: 'push: the folder of a journey holds a percent sign',
    ...pushOne(
      Object.fromEntries(
        Object.entries(renamedFolder(amster(), 'amsterService', 'a%2Fb')).map(
          ([file, text]) => [
            file,
            file.endsWith('a%2Fb.json')
              ? json({ ...JSON.parse(text), _id: 'a%2Fb' })
              : text,
          ]
        )
      )
    ),
  },
  {
    id: 'push: the folder of a journey holds a space and a dot',
    ...pushOne(renamedFolder(amster(), 'amsterService', '.my journey')),
  },
  {
    id: 'push: the folder of a journey holds a backslash',
    ...pushOne(renamedFolder(amster(), 'amsterService', 'a\\b')),
  },
  {
    id: 'push: the folder of a journey holds a placeholder',
    ...pushOne(renamedFolder(amster(), 'amsterService', '${x}')),
  },
  {
    id: 'push: the folder of a journey is named for another journey that exists',
    ...pushOne({
      ...renamedFolder(amster(), 'amsterService', 'ldapService'),
      ...Object.fromEntries(
        Object.entries(LDAP_FILES).map(([file, text]) => [
          file
            .replace('/ldapService/', '/other/')
            .replace('/other/ldapService.json', '/other/other.json'),
          text,
        ])
      ),
    }),
  },
  {
    id: 'push: the folder of a realm is a file',
    ...pushOne({ 'realms/alpha': 'a file\n', ...AMSTER_FILES }, []),
  },
  {
    id: 'push: the folder of journeys is a file',
    ...pushOne({ 'realms/alpha/journeys': 'a file\n' }),
  },
  {
    id: 'push: the folder of the nodes of a journey is a file',
    ...pushOne({
      [AMSTER_TREE]: amster()[AMSTER_TREE],
      'realms/alpha/journeys/amsterService/nodes': 'a file\n',
    }),
  },
  {
    id: 'push: the working directory is named',
    args: ['push', 'journeys', 'alpha', '-D', 'config'],
    files: Object.fromEntries(
      Object.entries(amster()).map(([file, text]) => [`config/${file}`, text])
    ),
    world: bare(),
  }
);

// the journeys step of the commands that run many steps ---------------------------------------------------------------------------
// `pull all`, `pull all-static` and `push all-static` run the journeys step with the options (no journey, the realm, no dependencies)
// that the step of each deployment gives it. The other steps fail on a tenant that holds only journeys: the snapshot keeps what the
// journeys step asked of the tenant, wrote into the tree and said, and whether the summary of the run lists it as a failed step.
const STEP = {
  step: 'journeys',
  requests: 'authenticationtrees/|/scripts/[0-9a-f-]{36}',
  files: '/journeys/',
  words: 'journey',
};
const all = (type, args = [], extra = {}) => ({
  args: ['pull', type, ...args],
  focus: STEP,
  world: defaultTenant(),
  ...extra,
});
const allPush = (files, args = [], extra = {}) => ({
  args: ['push', 'all-static', ...args],
  focus: { ...STEP, requests: 'authenticationtrees/' },
  files,
  world: bare(),
  ...extra,
});
for (const type of ['all-static', 'all']) {
  const name = `pull ${type}`;
  const rows = [
    { id: `${name}: every realm`, ...all(type) },
    { id: `${name}: one realm`, ...all(type, ['alpha']) },
    {
      id: `${name}: one realm named as a path`,
      ...all(type, ['/alpha']),
    },
    {
      id: `${name}: a tenant that holds no journeys`,
      ...all(type, [], { world: bare() }),
    },
    {
      id: `${name}: the scripts that the nodes use`,
      ...all(type, [], {
        world: { alpha: realmOf([PUSH_INNER], alphaScripts()) },
      }),
    },
    {
      id: `${name}: a node that the tenant does not have`,
      ...all(type, [], {
        world: {
          alpha: realmOf(
            [withoutNode(PUSH_INNER, SCRIPTED_NODE_ID)],
            alphaScripts()
          ),
        },
      }),
    },
    {
      id: `${name}: a node that the tenant does not have, --allow-failures`,
      ...all(type, ['--allow-failures'], {
        world: {
          alpha: realmOf(
            [withoutNode(PUSH_INNER, SCRIPTED_NODE_ID)],
            alphaScripts()
          ),
        },
      }),
    },
    {
      id: `${name}: the tenant cannot list its journeys`,
      ...all(type, [], {
        fake: failing(
          GET(
            '/realms/alpha/realm-config/authentication/authenticationtrees/trees?'
          )
        ),
      }),
    },
    {
      id: `${name}: the folder of the journeys cannot be written`,
      ...all(type, ['alpha'], {
        dirs: ['realms/alpha/journeys'],
        chmod: { 'realms/alpha/journeys': 0o555 },
      }),
    },
    {
      id: `${name}: journeys are in the tree already`,
      ...all(type, ['alpha'], {
        files: { ...STALE },
      }),
    },
    {
      id: `${name}, ForgeOps: every realm`,
      ...all(type, [], {
        deploy: 'forgeops',
        world: withRoot(defaultTenant()),
      }),
    },
    {
      id: `${name}, ForgeOps: the root realm`,
      ...all(type, ['/'], {
        deploy: 'forgeops',
        world: withRoot(defaultTenant()),
      }),
    },
    {
      id: `${name}, Classic: every realm`,
      ...all(type, [], { deploy: 'classic', world: withRoot(defaultTenant()) }),
    },
    {
      id: `${name}, Classic: a node that the tenant does not have`,
      ...all(type, [], {
        deploy: 'classic',
        world: withRoot({
          alpha: realmOf(
            [withoutNode(PUSH_INNER, SCRIPTED_NODE_ID)],
            alphaScripts()
          ),
        }),
      }),
    },
  ];
  // `pull all` and `pull all-static` have each a step of their own for every deployment: the rows that tell the steps apart
  // are kept for both, the rest only for `pull all-static`
  const shared =
    /every realm|the scripts that the nodes use|a node that the tenant does not have$|holds no journeys|cannot list|one realm$/;
  add(...rows.filter(({ id }) => type === 'all-static' || shared.test(id)));
}
add(
  { id: 'push all-static: every realm', ...allPush(everyFile()) },
  { id: 'push all-static: one realm', ...allPush(everyFile(), ['alpha']) },
  {
    id: 'push all-static: one realm named as a path',
    ...allPush(everyFile(), ['/alpha']),
  },
  {
    id: 'push all-static: no journeys in the tree',
    ...allPush({ ...SCRIPT_FILES }),
  },
  {
    id: 'push all-static: the folder of journeys is empty',
    ...allPush({ ...SCRIPT_FILES }, [], { dirs: ['realms/alpha/journeys'] }),
  },
  {
    id: 'push all-static: a journey needs scripts that are not in the tree',
    ...allPush(INNER_FILES),
  },
  {
    id: 'push all-static: a journey needs an inner journey that is not in the tree',
    ...allPush({ ...TEST_FILES, ...SCRIPT_FILES }),
  },
  {
    id: 'push all-static: a journey needs an inner journey that is not in the tree, the tenant holds it',
    ...allPush({ ...TEST_FILES, ...SCRIPT_FILES }, [], {
      world: holding([PUSH_INNER]),
    }),
  },
  {
    id: 'push all-static: the file of a journey is not JSON',
    ...allPush(edited(alphaFiles(), INNER_TREE, '{ not json')),
  },
  {
    id: 'push all-static: the file of a journey is not JSON, --allow-failures',
    ...allPush(edited(alphaFiles(), INNER_TREE, '{ not json'), [
      '--allow-failures',
    ]),
  },
  {
    id: 'push all-static: the tenant fails one journey',
    ...allPush(alphaFiles(), [], {
      fake: failing(PUT_TREE('ConfigManagerPushTest')),
    }),
  },
  {
    id: 'push all-static: a journey does not validate',
    ...allPush(edited(amster(), AMSTER_TREE, brokenEntry)),
  },
  {
    id: 'push all-static: a script names an ESV that the tenant does not hold',
    ...allPush(innerFilesWith(ESV_TEXT), [], { fake: ESV_NOT_HELD }),
  },
  {
    id: 'push all-static: a node names an ESV that the tenant does not hold',
    ...allPush(
      edited(amster(), AMSTER_NODE, (node) => ({
        ...node,
        note: '&{esv.zion.secret}',
      })),
      [],
      {
        fake: ESV_NOT_HELD,
      }
    ),
  },
  {
    id: 'push all-static: the tenant cannot list its journeys',
    ...allPush(alphaFiles(), [], {
      fake: failing(
        GET(
          '/realms/alpha/realm-config/authentication/authenticationtrees/trees?'
        )
      ),
    }),
  },
  {
    id: 'push all-static, ForgeOps: a journey needs scripts that are not in the tree',
    ...allPush(INNER_FILES, [], {
      deploy: 'forgeops',
      world: { ...bare(), '/': realmOf([]) },
    }),
  },
  {
    id: 'push all-static, Classic: a journey needs scripts that are not in the tree',
    ...allPush(INNER_FILES, [], {
      deploy: 'classic',
      world: { ...bare(), '/': realmOf([]) },
    }),
  },
  {
    id: 'push all-static, ForgeOps: the root realm has journeys',
    ...allPush(
      {
        ...AMSTER_FILES,
        ...fixtureFiles('root', ['journeys/ldapService/'], 'root'),
      },
      [],
      {
        deploy: 'forgeops',
        world: { ...bare(), '/': realmOf([]) },
      }
    ),
  },
  {
    id: 'push all-static, Classic: the root realm has journeys',
    ...allPush(
      {
        ...AMSTER_FILES,
        ...fixtureFiles('root', ['journeys/ldapService/'], 'root'),
      },
      [],
      {
        deploy: 'classic',
        world: { ...bare(), '/': realmOf([]) },
      }
    ),
  },
  {
    id: 'push all-static, Cloud: the root realm has journeys',
    ...allPush(
      {
        ...AMSTER_FILES,
        ...fixtureFiles('root', ['journeys/ldapService/'], 'root'),
      },
      [],
      {
        world: { ...bare(), '/': realmOf([]) },
      }
    ),
  }
);

defineTypeTable(
  'config pull and push of journeys against a fake tenant',
  SCENARIOS,
  (scenario, forgeops) => {
    const world = scenario.world ?? defaultWorld();
    const classic = scenario.deploy === 'classic';
    const names = Object.keys(world).filter((realm) => realm !== '/');
    return {
      realms: forgeops || classic ? ['/', ...names] : names,
      journeyStore: Object.fromEntries(
        Object.entries(world).map(([realm, { trees, nodes }]) => [
          realm,
          { trees, nodes },
        ])
      ),
      scriptStore: Object.fromEntries(
        Object.entries(world).map(([realm, { scripts }]) => [realm, scripts])
      ),
    };
  },
  // a raw control character in a name or a message (the escape that starts a colour, for one) is written out in the snapshot
  { controls: true }
);
