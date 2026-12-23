import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * `config pull authz-policies` and `config push authz-policies`, driven as the real CLI of this checkout against a fake tenant (the
 * table runner is `test/utils/ConfigTypeTable.js`; its head says what a scenario may say and what the snapshot holds). `world` is
 * the authorization configuration of the tenant, by realm (see `test/utils/FakeAmAuthzIga.mjs`).
 *
 * The scenarios were recorded on the code that existed before the library's file-set functions of the policy sets were used (the
 * base commit of the pull request that added this file). The pull request that moves `authz-policies` onto the library re-records
 * the rows that change and says why each does. A comment `changes in the rewire` (or `may change in the rewire`) names the rows
 * that are expected to change, with the reason; `stays in the rewire` names what looks as if it should change and does not. The
 * requests, the bodies and the files of the other rows must stay as they are, byte for byte; their printed text moves only where
 * the library says a thing in its own words.
 *
 * The tenant is a Cloud tenant (a ForgeOps one where the row says so) with realm alpha unless a row names its realms. All names
 * and values are sample data.
 */

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** A policy set, a policy and a resource type as the tenant holds them, and as a file holds them. */
const set = (name, more = {}) => ({ name, ...more });
const policy = (name, applicationName, more = {}) => ({
  _id: name,
  name,
  applicationName,
  resourceTypeUuid: 'rt-url',
  ...more,
});
const type = (uuid = 'rt-url', name = 'URL', more = {}) => ({
  uuid,
  name,
  ...more,
});

/** The members that the tenant adds to an object, which a pull keeps and a push does not send. */
const stamps = {
  _rev: '7',
  createdBy: 'zion-service-account',
  lastModifiedBy: 'zion-service-account',
  lastModifiedDate: '2025-01-15T10:30:00.000Z',
};

/** The authorization configuration of a realm with one policy set, one policy and one resource type. */
const realmOf = (name = 'zion') => ({
  policySets: [set(`${name}-set`)],
  policies: [policy(`${name}-allow`, `${name}-set`)],
  resourceTypes: [type()],
});

/** The files of the tree of a push, `realms/<realm>/authorization/...`. */
const typeFile = (realm, object, file = object.name) => ({
  [`realms/${realm}/authorization/resource-types/${file}.json`]:
    typeof object === 'string' ? object : json(object),
});
const setFile = (realm, object, folder = object.name) => ({
  [`realms/${realm}/authorization/policy-sets/${folder}/${folder}.json`]:
    json(object),
});
const policyFile = (realm, folder, object, file = object.name) => ({
  [`realms/${realm}/authorization/policy-sets/${folder}/policies/${file}.json`]:
    typeof object === 'string' ? object : json(object),
});
/** The files of `realmOf(name)`, with the policy as a push reads it (no `_id`: the push takes the name). */
const treeOf = (realm, name = 'zion') => ({
  ...typeFile(realm, type()),
  ...setFile(realm, set(`${name}-set`)),
  ...policyFile(
    realm,
    `${name}-set`,
    policy(`${name}-allow`, `${name}-set`, { _id: undefined })
  ),
});

const LONG_NAME = 'p'.repeat(300);

const SCENARIOS = [];
const add = (...scenarios) => SCENARIOS.push(...scenarios);

// --- pull: realms/<realm>/authorization/{policy-sets/<set>/{<set>.json,policies/<policy>.json},resource-types/<type>.json}
add(
  {
    // changes in the rewire: the library lists the sets of a realm right before it reads them (today the lists of every realm come first), and reads a resource type once per realm (today once for each policy that uses it)
    id: 'authz pull: the sets of every realm are listed first, then read in the order of their names; each policy reads its resource type again',
    args: ['pull', 'authz-policies'],
    realms: ['bravo', '/', 'alpha'],
    world: {
      '/': { policySets: [set('root-set')] },
      alpha: {
        policySets: [
          set('zion-set'),
          set('matrix-set', { resourceTypeUuids: ['rt-unused'] }),
        ],
        policies: [policy('allow', 'matrix-set'), policy('deny', 'matrix-set')],
        resourceTypes: [type(), type('rt-unused', 'Unused')],
      },
      bravo: {},
    },
  },
  {
    id: 'authz pull: the files keep _rev and the modified properties, a set gets its name and a resource type its uuid as _id, the keys are sorted',
    args: ['pull', 'authz-policies'],
    world: {
      alpha: {
        policySets: [set('zion-set', { displayName: 'Zion', ...stamps })],
        policies: [
          policy('zion-allow', 'zion-set', {
            actionValues: { POST: true, GET: false },
            ...stamps,
          }),
        ],
        resourceTypes: [type('rt-url', 'URL', stamps)],
      },
    },
  },
  {
    // changes in the rewire: the library writes every ${ of a text escaped, so that a push reads it as text
    id: 'authz pull: a placeholder in a text of the tenant is written as it is',
    args: ['pull', 'authz-policies'],
    world: {
      alpha: {
        policySets: [set('zion-set', { description: 'for ${MATRIX_HOST}' })],
      },
    },
  },
  {
    id: 'authz pull: the realm argument / pulls the root realm only, into realms/root, and reads no realm list',
    args: ['pull', 'authz-policies', '/'],
    world: {
      '/': { policySets: [set('root-set')] },
      alpha: { policySets: [set('alpha-set')] },
    },
  },
  {
    // changes in the rewire: the sets of alpha are listed after the root realm was read, not before (as the first row says)
    id: 'authz pull: on ForgeOps every realm is pulled, the root realm into realms/root',
    args: ['pull', 'authz-policies'],
    deploy: 'forgeops',
    realms: ['/', 'alpha'],
    world: { '/': { policySets: [set('root-set')] } },
  },
  {
    // changes in the rewire: the library leaves out that policy (its resource type is not in the set) and writes the others
    id: 'authz pull: a policy whose resource type cannot be read is written, its set fails and the later policies are not; other sets are pulled',
    args: ['pull', 'authz-policies'],
    world: {
      alpha: {
        policySets: [set('a-set'), set('b-set')],
        policies: [
          policy('first', 'a-set'),
          policy('lost', 'a-set', { resourceTypeUuid: 'rt-gone' }),
          policy('later', 'a-set'),
        ],
        resourceTypes: [type()],
      },
    },
  },
  {
    id: 'authz pull: policies that cannot be listed fail their set, whose file is written; other sets are pulled',
    args: ['pull', 'authz-policies'],
    world: { alpha: { policySets: [set('a-set'), set('b-set')] } },
    fake: { failRequests: [{ method: 'GET', path: '%22a-set%22' }] },
  },
  {
    id: 'authz pull: a set that cannot be read fails and nothing of it is written; other sets are pulled',
    args: ['pull', 'authz-policies'],
    world: { alpha: { policySets: [set('a-set'), set('b-set')] } },
    fake: { failRequests: [{ method: 'GET', path: '/applications/a-set' }] },
  },
  {
    id: 'authz pull: a realm whose sets cannot be listed is one failure and the others are pulled; --allow-failures exits 0',
    args: ['pull', 'authz-policies', '--allow-failures'],
    realms: ['alpha', 'bravo'],
    world: { bravo: { policySets: [set('bravo-set')] } },
    fake: {
      failRequests: [{ method: 'GET', path: '/realms/alpha/applications?' }],
    },
  },
  {
    // may change in the rewire: the library refuses a/b and .. as findings, which fail a command that does not keep the warning, and it writes C:zion under an encoded folder name
    id: 'authz pull: a set whose name cannot name a folder is skipped with a warning and the command succeeds',
    args: ['pull', 'authz-policies'],
    world: {
      alpha: {
        policySets: [set('a/b'), set('..'), set('C:zion'), set('ok-set')],
      },
    },
  },
  {
    // changes in the rewire: a policy name that is not one name of a request path (/, %, a control character, a blank at an end) or holds ${ is a refused finding and is not written; the resource type is read once
    id: 'authz pull: policy names with a slash, a percent sign, a blank at an end, a line break or a placeholder get a file',
    args: ['pull', 'authz-policies'],
    world: {
      alpha: {
        policySets: [set('zion-set')],
        policies: [
          policy('a/b', 'zion-set'),
          policy('100%', 'zion-set'),
          policy(' pad ', 'zion-set'),
          policy('two\nlines', 'zion-set'),
          policy('${name}', 'zion-set'),
        ],
        resourceTypes: [type()],
      },
    },
  },
  {
    // changes in the rewire: the library refuses the name .. as a finding and writes the other policies of the set
    id: 'authz pull: a policy named .. fails its set and the later policies are not written',
    args: ['pull', 'authz-policies'],
    world: {
      alpha: {
        policySets: [set('zion-set')],
        policies: [policy('..', 'zion-set'), policy('later', 'zion-set')],
        resourceTypes: [type()],
      },
    },
  },
  {
    // changes in the rewire: the library keeps the name that sorts first (Allow), reports allow as a collision and writes the other policies
    id: 'authz pull: of two policy names that differ only in case the second fails the set and the later policies are not written',
    args: ['pull', 'authz-policies'],
    world: {
      alpha: {
        policySets: [set('zion-set')],
        policies: [
          policy('allow', 'zion-set'),
          policy('Allow', 'zion-set'),
          policy('later', 'zion-set'),
        ],
        resourceTypes: [type()],
      },
    },
  },
  {
    // changes in the rewire: a collision finding, and the uuid that sorts first, rt-url, keeps the file
    id: 'authz pull: of two resource types with one name the file of the later one replaces the first without a word',
    args: ['pull', 'authz-policies'],
    world: {
      alpha: {
        policySets: [set('zion-set')],
        policies: [
          policy('allow', 'zion-set'),
          policy('deny', 'zion-set', { resourceTypeUuid: 'rt-zed' }),
        ],
        resourceTypes: [type(), type('rt-zed', 'URL')],
      },
    },
  },
  {
    id: 'authz pull: a long policy name is shortened with a checksum, a slash in a resource type name is encoded',
    args: ['pull', 'authz-policies', 'alpha'],
    world: {
      alpha: {
        policySets: [set('zion-set')],
        policies: [policy(LONG_NAME, 'zion-set')],
        resourceTypes: [type('rt-url', 'URL / REST')],
      },
    },
  },
  {
    // changes in the rewire: a selection reads the named set by its name, so the sets are not listed
    id: 'authz pull: --set-id lists the sets and pulls that set, its policies and their resource types only',
    args: ['pull', 'authz-policies', 'alpha', '--set-id', 'zion-set'],
    world: {
      alpha: {
        policySets: [set('matrix-set'), set('zion-set')],
        policies: [policy('zion-allow', 'zion-set')],
        resourceTypes: [type()],
      },
    },
  },
  {
    // changes in the rewire: no list; the read of the set by its name answers 404
    id: 'authz pull: --set-id of a set that the realm does not hold fails after the list of the sets',
    args: ['pull', 'authz-policies', 'alpha', '--set-id', 'nobody-set'],
    world: { alpha: realmOf() },
  },
  {
    // changes in the rewire: the library refuses such a name, and no request is sent for it
    id: 'authz pull: --set-id of a listed set whose name cannot name a folder fails after the list of the sets',
    args: ['pull', 'authz-policies', 'alpha', '--set-id', 'a/b'],
    world: { alpha: { policySets: [set('a/b')] } },
  },
  {
    id: 'authz pull: --set-id without a realm on a tenant with two realms fails after the realm list',
    args: ['pull', 'authz-policies', '--set-id', 'zion-set'],
    realms: ['alpha', 'bravo'],
    world: { alpha: realmOf() },
  },
  {
    // changes in the rewire: the library pulls the whole set of the policy (it also reads the policies of the set and the type of each), and the command keeps the three files
    id: 'authz pull: -i finds the policy in the list of the realm and writes it, its set and its resource type only',
    args: ['pull', 'authz-policies', 'alpha', '-i', 'deny'],
    world: {
      alpha: {
        policySets: [set('zion-set')],
        policies: [
          policy('allow', 'zion-set', { resourceTypeUuid: 'rt-two' }),
          policy('deny', 'zion-set'),
        ],
        resourceTypes: [type(), type('rt-two', 'Two')],
      },
    },
  },
  {
    id: 'authz pull: -i of a policy that the realm does not hold fails and writes nothing',
    args: ['pull', 'authz-policies', 'alpha', '-i', 'nobody'],
    world: { alpha: realmOf() },
  },
  {
    id: 'authz pull: -i without a realm on a tenant with two realms fails after the realm list',
    args: ['pull', 'authz-policies', '-i', 'zion-allow'],
    realms: ['alpha', 'bravo'],
    world: { alpha: realmOf() },
  },
  {
    id: 'authz pull: -i of a policy whose set name cannot name a folder fails',
    args: ['pull', 'authz-policies', 'alpha', '-i', 'allow'],
    world: { alpha: { policies: [policy('allow', 'a/b')] } },
  },
  {
    // changes in the rewire: the library reads the set of the policy with its policies, so the requests differ
    id: 'authz pull: -i whose resource type cannot be read writes nothing and fails',
    args: ['pull', 'authz-policies', 'alpha', '-i', 'zion-allow'],
    world: { alpha: { ...realmOf(), resourceTypes: [] } },
  },
  {
    // changes in the rewire: the library takes the realms in the order of their folder names and the sets by name; the files are the same
    id: 'authz pull: --config-file reads the listed sets in the order of the file, without a list; the realm argument is not used',
    args: ['pull', 'authz-policies', 'alpha', '--config-file', 'sets.json'],
    realms: ['alpha', 'bravo'],
    files: {
      'sets.json': json({ bravo: ['bravo-set'], alpha: ['z-set', 'a-set'] }),
    },
    world: {
      alpha: { policySets: [set('a-set'), set('z-set')] },
      bravo: { policySets: [set('bravo-set')] },
    },
  },
  {
    // changes in the rewire: the library reads a set that is named twice once
    id: 'authz pull: --config-file reads a set that it names twice twice, and a set that the realm does not hold fails',
    args: ['pull', 'authz-policies', '--config-file', 'sets.json'],
    files: { 'sets.json': json({ alpha: ['a-set', 'nobody-set', 'a-set'] }) },
    world: { alpha: { policySets: [set('a-set')] } },
  },
  {
    // changes in the rewire: the library refuses a selection that is not a list of names for each realm, with no request
    id: 'authz pull: --config-file with a text instead of a list reads each character of it as a set name',
    args: ['pull', 'authz-policies', '--config-file', 'sets.json'],
    files: { 'sets.json': json({ alpha: 'ab' }) },
    world: {},
  },
  {
    // may change in the rewire: the words of the refusal (the library refuses both before any request too)
    id: 'authz pull: --config-file with a set name .. or a realm that is a path fails without a request',
    args: ['pull', 'authz-policies', '--config-file', 'sets.json'],
    files: { 'sets.json': json({ alpha: ['..'], '../bravo': ['b-set'] }) },
    world: {},
  },
  {
    id: 'authz pull: --config-file that is not there fails before any request',
    args: ['pull', 'authz-policies', '--config-file', 'nobody.json'],
    world: {},
  },
  {
    id: 'authz pull: --set-id of a set that the realm does not hold fails also with --allow-failures',
    args: [
      'pull',
      'authz-policies',
      'alpha',
      '--set-id',
      'nobody-set',
      '--allow-failures',
    ],
    world: { alpha: realmOf() },
  },
  {
    id: 'authz pull: --set-id of a set whose policies cannot be listed is a failure that --allow-failures allows',
    args: [
      'pull',
      'authz-policies',
      'alpha',
      '--set-id',
      'a-set',
      '--allow-failures',
    ],
    world: { alpha: { policySets: [set('a-set')] } },
    fake: { failRequests: [{ method: 'GET', path: '%22a-set%22' }] },
  },
  {
    id: 'authz pull: -i of a policy whose set name cannot name a folder fails also with --allow-failures',
    args: [
      'pull',
      'authz-policies',
      'alpha',
      '-i',
      'allow',
      '--allow-failures',
    ],
    world: { alpha: { policies: [policy('allow', 'a/b')] } },
  },
  {
    id: 'authz pull: -i whose resource type cannot be read is a failure that --allow-failures allows',
    args: [
      'pull',
      'authz-policies',
      'alpha',
      '-i',
      'zion-allow',
      '--allow-failures',
    ],
    world: { alpha: { ...realmOf(), resourceTypes: [] } },
  },
  {
    id: 'authz pull: a list of realms that cannot be read fails the command also with --allow-failures',
    args: ['pull', 'authz-policies', '--allow-failures'],
    world: { alpha: realmOf() },
    fake: {
      failRequests: [{ method: 'GET', path: '/global-config/realms/' }],
    },
  },
  {
    id: 'authz pull: a login that fails fails the command before any request',
    args: ['pull', 'authz-policies'],
    world: {},
    fake: { failRequests: [{ method: 'POST', path: '/oauth2/access_token' }] },
  }
);

// --- push: resource types, then policy sets, then policies of each realm folder
add(
  {
    id: 'authz push: the realm folders in the order of their names, in each the resource types, sets, then policies, each read first, written without _rev and modified properties',
    args: ['push', 'authz-policies'],
    world: {
      '/': { policySets: [set('root-set')] },
      zion: { resourceTypes: [type()] },
    },
    files: {
      ...typeFile('zion', type()),
      ...setFile('root', set('root-set')),
      ...typeFile('alpha', type('rt-url', 'URL', stamps)),
      ...setFile('alpha', set('alpha-set', { _id: 'alpha-set', ...stamps })),
      ...policyFile(
        'alpha',
        'alpha-set',
        policy('alpha-allow', 'alpha-set', { _id: 'other-id', ...stamps })
      ),
    },
  },
  {
    // changes in the rewire: the sentence counts every pushed object, also the unchanged ones (the library does not say whether it wrote)
    id: 'authz push: what the tenant holds as it is is read and not written, and the sentence counts only what was written',
    args: ['push', 'authz-policies'],
    world: { alpha: realmOf() },
    files: treeOf('alpha'),
  },
  {
    id: 'authz push -F: each object is put without a read, a set that the tenant lacks is created after its PUT answers 404',
    args: ['push', 'authz-policies', '-F'],
    world: {
      alpha: { policies: realmOf().policies, resourceTypes: [type()] },
    },
    files: treeOf('alpha'),
  },
  {
    // stays in the rewire: the command still gives the library no realm
    id: 'authz push: the realm argument is not used, every realm folder is pushed',
    args: ['push', 'authz-policies', 'alpha'],
    world: {
      alpha: { resourceTypes: [type()] },
      bravo: { resourceTypes: [type()] },
    },
    files: {
      ...typeFile('alpha', type()),
      ...typeFile('bravo', type()),
    },
  },
  {
    id: 'authz push: a working directory without a realms folder is an error',
    args: ['push', 'authz-policies'],
    world: {},
  },
  {
    id: 'authz push: a realm folder without authorization files, and files that do not end in .json, send nothing',
    args: ['push', 'authz-policies'],
    world: {},
    dirs: ['realms/bravo'],
    files: {
      'realms/alpha/authorization/resource-types/notes.txt': 'not json',
      'realms/alpha/authorization/resource-types/URL.JSON': 'not json',
    },
  },
  {
    // changes in the rewire: the library ignores a file in policy-sets that is not a folder
    id: 'authz push: a file in policy-sets fails the whole realm before any write, the other realm is pushed; a file in realms is no realm',
    args: ['push', 'authz-policies'],
    world: {},
    files: {
      ...treeOf('alpha'),
      'realms/alpha/authorization/policy-sets/.DS_Store': 'x',
      'realms/notes.txt': 'not a realm',
      ...typeFile('bravo', type()),
    },
  },
  {
    // changes in the rewire: the library fails that set, writes the resource types and the other sets, and no policy of the realm
    id: 'authz push: a set folder without the file of the set fails the whole realm before any write',
    args: ['push', 'authz-policies'],
    world: {},
    files: {
      ...treeOf('alpha'),
      ...policyFile('alpha', 'bare-set', policy('lonely', 'bare-set')),
    },
  },
  {
    // changes in the rewire: the library writes the resource types, the sets and the other policies; only that file is an error
    id: 'authz push: a policy file that is not JSON fails the whole realm before any write, the other realm is still read',
    args: ['push', 'authz-policies'],
    world: { bravo: { resourceTypes: [type()] } },
    files: {
      ...treeOf('alpha'),
      ...policyFile('alpha', 'zion-set', '{ not json', 'broken'),
      ...typeFile('bravo', type()),
    },
  },
  {
    id: 'authz push: placeholders are filled from -E, then --env-file, then the environment of the process',
    args: [
      'push',
      'authz-policies',
      '-E',
      'ONE=from-option',
      '--env-file',
      'values.env',
    ],
    env: { THREE: 'from-process', TWO: 'not-used' },
    world: {},
    files: {
      'values.env': 'ONE=not-used\nTWO=from-env-file\n',
      ...typeFile(
        'alpha',
        type('rt-url', 'URL', { description: '${ONE} ${TWO} ${THREE}' })
      ),
    },
  },
  {
    // changes in the rewire: the library writes the resource types, the sets and the other policies; only that file is an error
    id: 'authz push: a placeholder without a value fails the whole realm before any write',
    args: ['push', 'authz-policies'],
    world: {},
    files: {
      ...treeOf('alpha'),
      ...policyFile(
        'alpha',
        'zion-set',
        policy('needs-value', 'zion-set', { description: '${NOBODY_HOST}' })
      ),
    },
  },
  {
    // changes in the rewire: the library puts the value into the string as its content, so the file stays JSON
    id: 'authz push: a value with a double quote breaks the JSON of its file and the realm fails',
    args: ['push', 'authz-policies', '-E', 'WHO=the "one"'],
    world: {},
    files: typeFile('alpha', type('rt-url', 'URL', { description: '${WHO}' })),
  },
  {
    // may change in the rewire: the summary counts and names objects, not realms
    id: 'authz push: a resource type that cannot be written stops the sets and policies of its realm, the other realm is pushed; --allow-failures exits 0',
    args: ['push', 'authz-policies', '--allow-failures'],
    world: {},
    files: { ...treeOf('alpha'), ...typeFile('bravo', type()) },
    fake: {
      failRequests: [
        { method: 'PUT', path: '/realms/alpha/resourcetypes/rt-url' },
      ],
    },
  },
  {
    // may change in the rewire: the summary counts and names objects, not realms
    id: 'authz push: a set that cannot be written stops the policies of its realm; the other sets are still written',
    args: ['push', 'authz-policies'],
    world: { alpha: { resourceTypes: [type()] } },
    files: {
      ...treeOf('alpha'),
      ...setFile('alpha', set('a-set')),
    },
    fake: {
      failRequests: [{ method: 'PUT', path: '/applications/a-set' }],
    },
  },
  {
    // changes in the rewire: the library refuses the later file of one uuid or name, and then tries no later step of the realm, here no set and no policy
    id: 'authz push: of two files with one uuid or one name the later one wins without a word',
    args: ['push', 'authz-policies'],
    world: { alpha: { policySets: [set('zion-set')] } },
    files: {
      ...typeFile('alpha', type('rt-url', 'First')),
      ...typeFile('alpha', type('rt-url', 'Second')),
      ...setFile('alpha', set('zion-set')),
      ...policyFile(
        'alpha',
        'zion-set',
        policy('allow', 'zion-set', { description: 'first' }),
        'first'
      ),
      ...policyFile(
        'alpha',
        'zion-set',
        policy('allow', 'zion-set', { description: 'second' }),
        'second'
      ),
    },
  },
  {
    // changes in the rewire: the library refuses a file without a uuid or a name; the type file fails first, so nothing else of the realm is sent
    id: 'authz push: a resource type without a uuid and a policy without a name are pushed to the id undefined',
    args: ['push', 'authz-policies'],
    world: { alpha: { policySets: [set('zion-set')] } },
    files: {
      ...typeFile('alpha', { name: 'NoUuid' }),
      ...setFile('alpha', set('zion-set')),
      ...policyFile(
        'alpha',
        'zion-set',
        { applicationName: 'zion-set' },
        'no-name'
      ),
    },
  },
  {
    // changes in the rewire: the library refuses a set file that lies in another folder, and a policy that does not name the set of its folder, so nothing is sent
    id: 'authz push: a set and a policy that do not belong to their folder are pushed as their files say',
    args: ['push', 'authz-policies'],
    world: {},
    files: {
      ...setFile('alpha', set('matrix-set'), 'zion-set'),
      ...policyFile('alpha', 'zion-set', policy('allow', 'other-set')),
    },
  },
  {
    // changes in the rewire: the library refuses a name that is not one name of a request path before any request for it
    id: 'authz push: hostile policy names: a slash goes into the path, a ? starts a query, a dot segment is refused by the request guard',
    args: ['push', 'authz-policies'],
    world: { alpha: { policySets: [set('zion-set')] } },
    files: {
      ...setFile('alpha', set('zion-set')),
      ...policyFile('alpha', 'zion-set', policy('a/b', 'zion-set'), 'one'),
      ...policyFile('alpha', 'zion-set', policy('x?y', 'zion-set'), 'two'),
      ...policyFile('alpha', 'zion-set', policy('..', 'zion-set'), 'three'),
    },
  },
  {
    // changes in the rewire: the library reads the ESVs of the tenant and refuses a file that names one that it does not hold, unless --allow-unresolved-esv is given (the push gains the option)
    id: 'authz push: a policy that names an ESV that the tenant does not hold is written',
    args: ['push', 'authz-policies'],
    world: { alpha: { policySets: [set('zion-set')] } },
    files: {
      ...policyFile(
        'alpha',
        'zion-set',
        policy('allow', 'zion-set', {
          resources: ['https://&{esv.zion.host}/*'],
        })
      ),
      ...setFile('alpha', set('zion-set')),
    },
    fake: { variables: [], secrets: [] },
  },
  {
    // may change in the rewire: the words of the refusal
    id: 'authz push: a realm folder that holds a path as %2f is refused by the request guard and nothing is sent',
    args: ['push', 'authz-policies'],
    world: {},
    files: typeFile('a%2fb', type()),
  },
  {
    // changes in the rewire: the library refuses a name that is not one name of a request path before any request for it
    id: 'authz push: a policy set name with a ? goes into the request path',
    args: ['push', 'authz-policies'],
    world: {},
    files: setFile('alpha', set('zion-set?x')),
  },
  {
    // changes in the rewire: the library refuses a uuid that is not one name of a request path before any request for it
    id: 'authz push: a resource type uuid with a slash goes into the request path',
    args: ['push', 'authz-policies'],
    world: {},
    files: typeFile('alpha', type('a/b', 'Slash'), 'slash'),
  },
  {
    // changes in the rewire: the library reads the ESVs of the tenant first
    id: 'authz push: a policy that names an ESV that the tenant holds is written',
    args: ['push', 'authz-policies'],
    world: { alpha: { policySets: [set('zion-set')] } },
    files: {
      ...policyFile(
        'alpha',
        'zion-set',
        policy('allow', 'zion-set', {
          resources: ['https://&{esv.zion.host}/*'],
        })
      ),
      ...setFile('alpha', set('zion-set')),
    },
    fake: { variables: ['esv-zion-host'], secrets: [] },
  },
  {
    // changes in the rewire: a realm folder that is a link out of the working directory is a failure; it was left out without a word
    id: 'authz push: a realm folder that is a link out of the working directory is left out without a word',
    args: ['push', 'authz-policies'],
    world: {},
    files: typeFile('alpha', type()),
    outside: {
      'elsewhere/authorization/resource-types/URL.json': json(type()),
    },
    links: { 'realms/bravo': 'elsewhere' },
  },
  {
    id: 'authz push: a login that fails fails the command before any request',
    args: ['push', 'authz-policies'],
    world: {},
    files: treeOf('alpha'),
    fake: { failRequests: [{ method: 'POST', path: '/oauth2/access_token' }] },
  }
);

defineTypeTable(
  'config pull and push of authorization policies against a fake tenant',
  SCENARIOS,
  (scenario) => {
    // the authorization configuration of the tenant goes to the fake in its environment (see test/utils/FakeAmAuthzIga.mjs)
    process.env.FAKE_AM_AUTHZ_IGA_TENANT = JSON.stringify({
      authz: scenario.world,
    });
    return { realms: scenario.realms ?? ['alpha'] };
  },
  { controls: true }
);
