import { nameInFolder } from '../../src/utils/ConfigTreePath.ts';
import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * `config pull authz-policies` and `config push authz-policies`, driven as the real CLI of this checkout against a fake tenant (the
 * table runner is `test/utils/ConfigTypeTable.js`; its head says what a scenario may say and what the snapshot holds). `world` is
 * the authorization configuration of the tenant, by realm (see `test/utils/FakeAmAuthzIga.mjs`).
 *
 * The rows were first recorded on the CLI's own code, and the pull request that moved `authz-policies` onto the library's
 * file-set functions of the policy sets (`pullPolicySetsConfig`, `pushPolicySetsConfig`) recorded again the rows that changed. A
 * comment `changed with the library` says what a row did before and does now; the requests, the bodies and the files of a row
 * without one are the same, byte for byte, and its printed text moved only where the library says a thing in its own words.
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
    // changed with the library: the sets of a realm are listed right before they are read (the lists of every realm came first), and a resource type is read once per realm (it was read once for each policy that used it)
    id: 'authz pull: each realm lists its sets and reads them in the order of their names; a resource type is read once per realm',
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
    // changed with the library: every ${ of a text is written escaped, so that a push reads it as text (it was written as it was)
    id: 'authz pull: a placeholder in a text of the tenant is written escaped',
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
    // changed with the library: the sets of alpha are listed after the root realm was read, not before (as the first row says)
    id: 'authz pull: on ForgeOps every realm is pulled, the root realm into realms/root',
    args: ['pull', 'authz-policies'],
    deploy: 'forgeops',
    realms: ['/', 'alpha'],
    world: { '/': { policySets: [set('root-set')] } },
  },
  {
    // changed with the library: that policy is left out and the others are written (it was written, its set failed and the later policies were not)
    id: 'authz pull: a policy whose resource type cannot be read is not written; the other policies and sets are pulled',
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
    // changed with the library: a/b and .. are failures (they were a warning and the command succeeded), and C:zion is written under an encoded folder name (it was skipped)
    id: 'authz pull: a set named a/b or .. fails the command, a set named C:zion is written under an encoded name',
    args: ['pull', 'authz-policies'],
    world: {
      alpha: {
        policySets: [set('a/b'), set('..'), set('C:zion'), set('ok-set')],
      },
    },
  },
  {
    // changed with the library: a policy name that is not one name of a request path (/, %, a control character, a blank at an end) or holds ${ is a failure and is not written (it got a file, and the command succeeded); the resource type is read once
    id: 'authz pull: policy names with a slash, a percent sign, a blank at an end, a line break or a placeholder fail and get no file',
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
    // changed with the library: the name .. is refused and the other policies of the set are written (they were not)
    id: 'authz pull: a policy named .. fails and the other policies of its set are written',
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
    // changed with the library: the name that sorts first (Allow) keeps the file, allow is a collision and the other policies are written (the second name in the order of the list failed the set)
    id: 'authz pull: of two policy names that differ only in case the one that sorts first keeps the file and the other fails',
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
    // changed with the library: a collision is reported and the uuid that sorts first, rt-url, keeps the file (the later one replaced it without a word)
    id: 'authz pull: of two resource types with one name the uuid that sorts first keeps the file and the other fails',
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
    // changed with the library: the named set is read by its name, so the sets are not listed
    id: 'authz pull: --set-id reads that set by its name, with its policies and their resource types only',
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
    // changed with the library: the sets are not listed; the read of the set by its name answers 404
    id: 'authz pull: --set-id of a set that the realm does not hold fails after the read by its name',
    args: ['pull', 'authz-policies', 'alpha', '--set-id', 'nobody-set'],
    world: { alpha: realmOf() },
  },
  {
    // changed with the library: such a name is refused and no request is sent for it
    id: 'authz pull: --set-id of a set name that is not one name fails without a request',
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
    // changed with the library: the whole set of the policy is read (the policies of the set and the type of each too), and the command keeps the three files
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
    // changed with the library: only the requests (the whole set of the policy is read); what the other policies of the set cannot be read for is not reported
    id: 'authz pull: -i writes its policy although other policies of the set cannot be pulled',
    args: ['pull', 'authz-policies', 'alpha', '-i', 'allow'],
    world: {
      alpha: {
        policySets: [set('zion-set')],
        policies: [
          policy('allow', 'zion-set'),
          policy('lost', 'zion-set', { resourceTypeUuid: 'rt-gone' }),
          policy('a/b', 'zion-set'),
        ],
        resourceTypes: [type()],
      },
    },
  },
  {
    // changed with the library: only the requests (the whole set of the policy is read)
    id: 'authz pull: -i writes the policy of exactly that id, not one whose id starts with it',
    args: ['pull', 'authz-policies', 'alpha', '-i', 'allow'],
    world: {
      alpha: {
        policySets: [set('zion-set')],
        policies: [
          policy('allow-two', 'zion-set'),
          policy('allow', 'zion-set'),
        ],
        resourceTypes: [type()],
      },
    },
  },
  {
    // changed with the library: the whole set of the policy is read, and the words of the failure
    id: 'authz pull: -i of a policy whose resource type cannot be written to a file fails',
    args: ['pull', 'authz-policies', 'alpha', '-i', 'zion-allow'],
    world: {
      alpha: { ...realmOf(), resourceTypes: [type('rt-url', '..')] },
    },
  },
  {
    // changed with the library: it fails whatever --allow-failures says (a set named `undefined` was read and that failure was allowed)
    id: 'authz pull: -i of a policy that names no policy set fails also with --allow-failures',
    args: [
      'pull',
      'authz-policies',
      'alpha',
      '-i',
      'lone',
      '--allow-failures',
    ],
    world: {
      alpha: {
        policies: [{ _id: 'lone', name: 'lone', resourceTypeUuid: 'rt-url' }],
        resourceTypes: [type()],
      },
    },
  },
  {
    // changed with the library: of two policy names that differ only in case one has the file, and -i of the other fails (its three files were written)
    id: 'authz pull: -i of a policy whose name differs only in case from one that sorts first fails and names both',
    args: ['pull', 'authz-policies', 'alpha', '-i', 'zion-allow'],
    world: {
      alpha: {
        policySets: [set('zion-set')],
        policies: [
          policy('zion-allow', 'zion-set'),
          policy('Zion-allow', 'zion-set'),
        ],
        resourceTypes: [type()],
      },
    },
  },
  {
    // changed with the library: of two resource types with one name one has the file, and -i of a policy that uses the other fails (its three files were written)
    id: 'authz pull: -i of a policy whose resource type shares its file name with a type that sorts first fails and names both',
    args: ['pull', 'authz-policies', 'alpha', '-i', 'mine'],
    world: {
      alpha: {
        policySets: [set('zion-set')],
        policies: [
          policy('mine', 'zion-set', { resourceTypeUuid: 'rt-zed' }),
          policy('other', 'zion-set'),
        ],
        resourceTypes: [type(), type('rt-zed', 'URL')],
      },
    },
  },
  {
    // changed with the move: the id is written out, so that no raw control character reaches the terminal
    id: 'authz pull: -i of an id with a control character that the realm does not hold says it written out',
    args: ['pull', 'authz-policies', 'alpha', '-i', 'no\u001bbody'],
    world: { alpha: realmOf() },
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
    // changed with the library: the set of the policy is read with its policies, so the requests differ
    id: 'authz pull: -i whose resource type cannot be read writes nothing and fails',
    args: ['pull', 'authz-policies', 'alpha', '-i', 'zion-allow'],
    world: { alpha: { ...realmOf(), resourceTypes: [] } },
  },
  {
    // changed with the library: the realms are read in the order of their folder names and the sets by name (they were read in the order of the file); the files are the same
    id: 'authz pull: --config-file reads the listed sets, without a list, realms and sets in the order of their names',
    args: ['pull', 'authz-policies', '--config-file', 'sets.json'],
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
    // a realm that is given limits the sets of the file (they were pulled for every realm of the file)
    id: 'authz pull: a realm argument limits the sets of a --config-file to that realm',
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
    // changed with the library: a set that is named twice is read once (it was read twice)
    id: 'authz pull: --config-file reads a set that it names twice once, and a set that the realm does not hold fails',
    args: ['pull', 'authz-policies', '--config-file', 'sets.json'],
    files: { 'sets.json': json({ alpha: ['a-set', 'nobody-set', 'a-set'] }) },
    world: { alpha: { policySets: [set('a-set')] } },
  },
  {
    // changed with the library: a selection that is not a list of names for each realm is refused, with no request (each character of the text was read as a set name)
    id: 'authz pull: --config-file with a text instead of a list is refused without a request',
    args: ['pull', 'authz-policies', '--config-file', 'sets.json'],
    files: { 'sets.json': json({ alpha: 'ab' }) },
    world: {},
  },
  {
    // changed with the library: the words of the refusal (both were refused before any request too)
    id: 'authz pull: --config-file with a set name .. or a realm that is a path fails without a request',
    args: ['pull', 'authz-policies', '--config-file', 'sets.json'],
    files: { 'sets.json': json({ alpha: ['..'], '../bravo': ['b-set'] }) },
    world: {},
  },
  {
    id: 'authz pull: --config-file that names no realm pulls nothing and sends nothing',
    args: ['pull', 'authz-policies', '--config-file', 'sets.json'],
    files: { 'sets.json': json({}) },
    world: { alpha: realmOf() },
  },
  {
    // changed with the library: the file is refused as a whole, with its words (it failed before too, with `policySets[realm] is not iterable`)
    id: 'authz pull: --config-file that holds no list of names for a realm fails also with --allow-failures',
    args: [
      'pull',
      'authz-policies',
      '--config-file',
      'sets.json',
      '--allow-failures',
    ],
    files: { 'sets.json': json({ alpha: 5 }) },
    world: { alpha: realmOf() },
  },
  {
    id: 'authz pull: --config-file that is not there fails before any request',
    args: ['pull', 'authz-policies', '--config-file', 'nobody.json'],
    world: {},
  },
  {
    // changed with the library: the sets are not listed (as in the row without the option)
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
    // changed with the library: the set is read by its name, without a list
    id: 'authz pull: --set-id of a set whose policies cannot be listed fails although --allow-failures is given',
    exit: 1,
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
    // changed with the library: the policies of the set are read too, so the requests differ
    id: 'authz pull: -i whose resource type cannot be read fails although --allow-failures is given',
    exit: 1,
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
    id: 'authz pull: a tenant without policy sets writes nothing and succeeds',
    args: ['pull', 'authz-policies'],
    world: {},
  },
  {
    // changed with the library: every such type is a failure of its own and the policies that use it are written (the first failed its set and nothing after it was written)
    id: 'authz pull: a resource type whose name leaves no file name fails and is not written, the policies that use it are written',
    args: ['pull', 'authz-policies', 'alpha'],
    world: {
      alpha: {
        policySets: [set('zion-set')],
        policies: [
          policy('one', 'zion-set', { resourceTypeUuid: 'rt-dots' }),
          policy('two', 'zion-set', { resourceTypeUuid: 'rt-empty' }),
        ],
        resourceTypes: [type('rt-dots', '..'), type('rt-empty', '')],
      },
    },
  },
  {
    // changed with the library: the words of the refusal
    id: 'authz pull: a realm of the tenant whose name is not a name fails and the others are pulled',
    args: ['pull', 'authz-policies'],
    realms: ['alpha', 'a\\b'],
    world: { alpha: { policySets: [set('zion-set')] } },
  },
  {
    // changed with the library: the set is read by its name, without a list
    id: 'authz pull: --set-id of a set that cannot be read fails although --allow-failures is given',
    exit: 1,
    args: [
      'pull',
      'authz-policies',
      'alpha',
      '--set-id',
      'a-set',
      '--allow-failures',
    ],
    world: { alpha: { policySets: [set('a-set')] } },
    fake: { failRequests: [{ method: 'GET', path: '/applications/a-set' }] },
  },
  {
    id: 'authz pull: -i with a list of policies that cannot be read fails also with --allow-failures',
    args: [
      'pull',
      'authz-policies',
      'alpha',
      '-i',
      'zion-allow',
      '--allow-failures',
    ],
    world: { alpha: realmOf() },
    fake: { failRequests: [{ method: 'GET', path: '/policies?' }] },
  },
  {
    // changed with the library: such a name is refused and no request is sent (the sets were listed)
    id: 'authz pull: --set-id that goes out of the folder is refused without a request',
    args: ['pull', 'authz-policies', 'alpha', '--set-id', '../../outside'],
    world: { alpha: realmOf() },
  },
  {
    id: 'authz pull: -i that goes out of the folder is not a policy of the realm',
    args: ['pull', 'authz-policies', 'alpha', '-i', '../../outside'],
    world: { alpha: realmOf() },
  },
  {
    id: 'authz pull: --config-file that is not there fails also with --allow-failures',
    args: [
      'pull',
      'authz-policies',
      '--config-file',
      'nobody.json',
      '--allow-failures',
    ],
    world: {},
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
    // changed with the library: only the sentence, which counts every pushed object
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
    // changed with the library: the sentence counts every object that the push dealt with, also the unchanged ones (it counted only what was written; the library does not say whether it wrote)
    id: 'authz push: what the tenant holds as it is is read and not written, and the sentence counts every pushed object',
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
    // a realm that is given limits the push to its folder (every realm folder of the tree was pushed)
    id: 'authz push: a realm argument pushes the folder of that realm only',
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
    // changed with the library: a file in policy-sets that is not a folder is left alone (it failed the whole realm)
    id: 'authz push: a file in policy-sets or in realms is left alone',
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
    // changed with the library: that set fails, the resource types and the other sets are written and no policy of the realm is (nothing of the realm was sent)
    id: 'authz push: a set folder without the file of the set fails that set and stops the policies of its realm',
    args: ['push', 'authz-policies'],
    world: {},
    files: {
      ...treeOf('alpha'),
      ...policyFile('alpha', 'bare-set', policy('lonely', 'bare-set')),
    },
  },
  {
    // changed with the library: the resource types, the sets and the other policies are written and only that file fails (nothing of the realm was sent)
    id: 'authz push: a policy file that is not JSON fails alone, the other objects and the other realm are pushed',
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
    // changed with the library: the resource types, the sets and the other policies are written and only that file fails (nothing of the realm was sent)
    id: 'authz push: a placeholder without a value fails its file alone',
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
    // changed with the library: the value is the content of the string, so the file stays JSON (it broke the JSON and the realm failed)
    id: 'authz push: a value with a double quote arrives as the content of its string',
    args: ['push', 'authz-policies', '-E', 'WHO=the "one"'],
    world: {},
    files: typeFile('alpha', type('rt-url', 'URL', { description: '${WHO}' })),
  },
  {
    // changed with the library: the summary counts and names objects, not realms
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
    // changed with the library: the summary counts and names objects, not realms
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
    // changed with the library: the later file of one uuid or name is refused and no later step of the realm is tried, here no set and no policy (the later one won without a word)
    id: 'authz push: of two files with one uuid or one name the later one is refused and the later steps of the realm are not tried',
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
    // changed with the library: a file without a uuid or a name is refused, and as the type fails first nothing of the realm is sent (they were sent to the id undefined)
    id: 'authz push: a resource type without a uuid and a policy without a name are refused',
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
    // changed with the library: a set file in the folder of another set, and a policy that does not name the set of its folder, are refused (they were sent as their files say)
    id: 'authz push: a set and a policy that do not belong to their folder are refused',
    args: ['push', 'authz-policies'],
    world: {},
    files: {
      ...setFile('alpha', set('matrix-set'), 'zion-set'),
      ...policyFile('alpha', 'zion-set', policy('allow', 'other-set')),
    },
  },
  {
    // changed with the library: a name that is not one name of a request path is refused before any request for it (a slash went into the path, a ? started a query)
    id: 'authz push: a policy name with a slash, a ? or a dot segment is refused without a request',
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
    // changed with the library: the ESVs of the tenant are read, and a file that names one that it does not hold is refused unless --allow-unresolved-esv is given (it was written)
    id: 'authz push: a policy that names an ESV that the tenant does not hold is refused',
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
    id: 'authz push: --allow-unresolved-esv writes a policy that names an ESV that the tenant does not hold',
    args: ['push', 'authz-policies', '--allow-unresolved-esv'],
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
    // changed with the library: the words of the refusal
    id: 'authz push: a realm folder that holds a path as %2f is refused and nothing is sent',
    args: ['push', 'authz-policies'],
    world: {},
    files: typeFile('a%2fb', type()),
  },
  {
    // changed with the library: such a name is refused before any request for it (it went into the request path)
    id: 'authz push: a policy set name with a ? is refused without a request',
    args: ['push', 'authz-policies'],
    world: {},
    files: setFile('alpha', set('zion-set?x')),
  },
  {
    // changed with the library: such a uuid is refused before any request for it (it went into the request path)
    id: 'authz push: a resource type uuid with a slash is refused without a request',
    args: ['push', 'authz-policies'],
    world: {},
    files: typeFile('alpha', type('a/b', 'Slash'), 'slash'),
  },
  {
    // changed with the library: the ESVs of the tenant are read first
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
    // changed with the library: such a folder is a failure (it was left out without a word)
    id: 'authz push: a realm folder that is a link out of the working directory fails',
    args: ['push', 'authz-policies'],
    world: {},
    files: typeFile('alpha', type()),
    outside: {
      'elsewhere/authorization/resource-types/URL.json': json(type()),
    },
    links: { 'realms/bravo': 'elsewhere' },
  },
  {
    id: 'authz push: a working directory without a realms folder fails also with --allow-failures',
    args: ['push', 'authz-policies', '--allow-failures'],
    world: {},
  },
  {
    id: 'authz push: the name of a file is not read: a set with a long name and a policy and a type in files of other names are pushed by what they hold',
    args: ['push', 'authz-policies'],
    world: {},
    files: {
      ...typeFile('alpha', type(), 'neutral-type'),
      ...setFile('alpha', set(LONG_NAME), nameInFolder(LONG_NAME)),
      ...policyFile(
        'alpha',
        nameInFolder(LONG_NAME),
        policy(LONG_NAME, LONG_NAME),
        'neutral-policy'
      ),
    },
  },
  {
    // changed with the library: such a link is a failure (it was followed and the file was pushed), and a resource type that fails stops the sets of its realm
    id: 'authz push: a resource type file and a policy file that are links out of the working directory fail',
    args: ['push', 'authz-policies'],
    world: {},
    files: {
      ...setFile('alpha', set('zion-set')),
    },
    outside: {
      'elsewhere/URL.json': json(type()),
      'elsewhere/allow.json': json(
        policy('allow', 'zion-set', { _id: undefined })
      ),
    },
    links: {
      'realms/alpha/authorization/resource-types/URL.json':
        'elsewhere/URL.json',
      'realms/alpha/authorization/policy-sets/zion-set/policies/allow.json':
        'elsewhere/allow.json',
    },
  },
  {
    // changed with the library: such a link is a failure (it was followed and the set was pushed)
    id: 'authz push: a policy set folder that is a link out of the working directory fails',
    args: ['push', 'authz-policies'],
    world: {},
    files: {
      ...typeFile('alpha', type()),
      ...setFile('alpha', set('matrix-set')),
    },
    outside: {
      'elsewhere/zion-set/zion-set.json': json(set('zion-set')),
    },
    links: {
      'realms/alpha/authorization/policy-sets/zion-set': 'elsewhere/zion-set',
    },
  },
  {
    // changed with the library: only that set fails and the files of the other objects of the realm are written (the whole realm failed before anything was sent)
    id: 'authz push: a policy set folder that is a link to nowhere fails',
    args: ['push', 'authz-policies'],
    world: {},
    files: {
      ...typeFile('alpha', type()),
      ...setFile('alpha', set('matrix-set')),
    },
    links: {
      'realms/alpha/authorization/policy-sets/zion-set': 'elsewhere/zion-set',
    },
  },
  {
    // changed with the library: it is pushed (it was left out without a word)
    id: 'authz push: a realm folder that is a link inside the working directory is pushed',
    args: ['push', 'authz-policies'],
    world: {},
    files: typeFile('alpha', type()),
    innerLinks: { 'realms/bravo': 'realms/alpha' },
  },
  {
    // changed with the library: only the sentence, which counts every pushed object; the link was followed before too
    id: 'authz push: a policy set folder that is a link inside the working directory is pushed',
    args: ['push', 'authz-policies'],
    world: {},
    files: setFile('alpha', set('zion-set')),
    innerLinks: {
      'realms/bravo/authorization/policy-sets/zion-set':
        'realms/alpha/authorization/policy-sets/zion-set',
    },
  },
  {
    // changed with the library: each is a failure (the ones that led out were followed and pushed, the ones that led nowhere were left out without a word)
    id: 'authz push: a folder of a realm that is a link out of the working directory or to nowhere fails',
    args: ['push', 'authz-policies'],
    world: {},
    files: setFile('matrix', set('matrix-set')),
    outside: {
      'elsewhere/sets/bravo-set/bravo-set.json': json(set('bravo-set')),
      'elsewhere/authorization/resource-types/URL.json': json(type()),
    },
    links: {
      'realms/alpha/authorization/resource-types': 'elsewhere/gone',
      'realms/bravo/authorization/policy-sets': 'elsewhere/sets',
      'realms/matrix/authorization/policy-sets/matrix-set/policies':
        'elsewhere/gone',
      'realms/zion/authorization': 'elsewhere/authorization',
    },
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
