import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * `config pull service-objects` and `config push service-objects`, driven as the real CLI of this checkout against a fake
 * tenant (the table runner is `test/utils/ConfigTypeTable.js`; read its head for what a scenario may say and what the snapshot
 * holds). A scenario is one run of one command: its snapshot holds the exit code, the requests that reached the tenant in the
 * order in which they arrived (login left out), the bodies of the writes, the files that the run wrote, and what the command
 * printed.
 *
 * The scenarios were first recorded on the code that existed before the library's file-set functions of this type were used. The
 * commit that moved the type onto the library re-recorded the rows that changed, so that the difference between the two snapshots
 * is the differential of the move. A comment `changes in the rewire` above a scenario names a row that the move changed, with
 * the reason (each is in MIGRATION.md); where it says `(the printed words only)`, the requests, the bodies, the files and the
 * exit code are the old ones. A row without such a comment is the old one, byte for byte.
 *
 * The tenant is a Cloud tenant (a ForgeOps one where a row says so). It answers a search of managed objects with what the
 * `world` of the row says for that search, and every search that the world does not name with no entry; a write is taken as it
 * is sent. All names and values are sample data.
 */

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** The answer of a search as IDM gives it. */
const page = (result, pagedResultsCookie = null) => ({
  result,
  resultCount: result.length,
  pagedResultsCookie,
  totalPagedResultsPolicy: 'NONE',
  totalPagedResults: -1,
  remainingPagedResults: -1,
});

/** The URL fragment of the search of a type by a filter, as the request has it. */
const searchPath = (type, filter) =>
  `/openidm/managed/${type}?_queryFilter=${encodeURIComponent(filter)}&`;

/** The answer of the search `<field> eq "<value>"` of a type. */
const found = (type, field, value, ...objects) => ({
  method: 'GET',
  path: searchPath(type, `${field} eq "${value}"`),
  body: page(objects),
});

/** The types whose other searches find nothing. */
const TYPES = [
  'alpha_user',
  'alpha_role',
  'bravo_user',
  'user',
  'role',
  '__proto__',
  'constructor',
];

/** Every search that a row does not answer finds nothing. */
const NOTHING_ELSE = TYPES.map((type) => ({
  method: 'GET',
  path: `/openidm/managed/${type}?_queryFilter=`,
  body: page([]),
}));

const KIRK = {
  _id: 'b1-kirk',
  _rev: '11',
  userName: 'kirk',
  givenName: 'James',
  sn: 'Kirk',
  authzRoles: [],
};
const SPOCK = {
  _id: 'a2-spock',
  _rev: '12',
  userName: 'spock',
  givenName: 'Sample',
  sn: 'Spock',
};
const ROLE = {
  _id: 'c3-role',
  _rev: '13',
  name: 'Matrix Role',
  description: 'A sample role',
};

/** One entry of the config file. */
const entry = (searchField, searchValue, more = {}) => ({
  searchField,
  searchValue,
  fields: ['userName', 'givenName', 'sn'],
  overrides: {},
  ...more,
});
const byUserName = (value, more) => entry('userName', value, more);

/** The config file of a pull. */
const config = (selection) => ({ 'service-objects.json': json(selection) });

/** A config file with a type whose searches are not a list, between two that hold one search each. */
const ONE_TYPE_NOT_A_LIST = {
  alpha_user: [byUserName('kirk')],
  alpha_role: 5,
  bravo_user: [byUserName('spock')],
};

const PULL = [
  'pull',
  'service-objects',
  '--config-file',
  'service-objects.json',
];
const PUSH = ['push', 'service-objects'];

const SCENARIOS = [];
const add = (...scenarios) => SCENARIOS.push(...scenarios);

/**
 * Search values that hold a path, a control character, a name that a system keeps or more than a file name can, and two
 * that leave no file name (`..` and `.`). Each finds an object of its own.
 */
const HOSTILE_VALUES = [
  '..',
  '.',
  '../x',
  '../../x',
  'a/b',
  'a\\b',
  '..\\..\\x',
  '/etc/x',
  'C:\\x',
  '..C:/x',
  'a\u0000b',
  'a\nb',
  'a\tb',
  'n'.repeat(255),
  `/${'*'.repeat(200)}${'n'.repeat(100)}`,
  'CON',
  'nul.txt',
  'a.',
  'a ',
  '%2e%2e',
  '..foo',
  '.hidden',
  'a:b',
  '\u00fcn\u00ef',
  '${x}',
];

/**
 * The answers of the searches of the hostile values, with the value pasted into the filter as it is and with the
 * quotes and backslashes of it escaped.
 */
const HOSTILE_WORLD = HOSTILE_VALUES.flatMap((value, index) => {
  const object = { _id: `h${index}`, _rev: '1', userName: 'hostile' };
  return [
    found('alpha_user', 'userName', value, object),
    found('alpha_user', 'userName', value.replace(/[\\"]/g, '\\$&'), object),
  ];
});

/** The default world: two users and a role. */
const DEFAULT_WORLD = [
  found('alpha_user', 'userName', 'kirk', KIRK),
  found('alpha_user', 'userName', 'spock', SPOCK),
  found('alpha_role', 'name', 'Matrix Role', ROLE),
];

// ---------------------------------------------------------------------------------------------------------------------------
// pull: service-objects/<type>/<search value>.json
// ---------------------------------------------------------------------------------------------------------------------------
add(
  {
    id: 'service objects pull: one search for each entry, in the order of the file, and one file for each',
    args: PULL,
    files: config({
      alpha_user: [byUserName('kirk'), byUserName('spock')],
      alpha_role: [
        entry('name', 'Matrix Role', { fields: ['name', 'description'] }),
      ],
    }),
  },
  {
    id: 'service objects pull: the overrides are merged in, a placeholder in them stays one and a dollar brace of the tenant is escaped',
    args: PULL,
    files: config({
      alpha_user: [
        byUserName('kirk', {
          overrides: {
            password: '${ZION_PASSWORD}',
            givenName: 'Changed',
            authzRoles: ['one'],
            extra: { deep: '${DEEP}' },
          },
        }),
      ],
    }),
    world: [
      found('alpha_user', 'userName', 'kirk', {
        ...KIRK,
        sn: 'a ${NOT_A_PLACEHOLDER} of the tenant',
        lastModifiedDate: '2024-01-01',
        createdBy: 'someone',
        _refProperties: { _id: 'r' },
      }),
    ],
  },
  {
    // changes in the rewire: an entry without fields asks for `*` (before: an empty `_fields`)
    id: 'service objects pull: without fields and overrides every field is asked for',
    args: PULL,
    files: config({
      alpha_user: [{ searchField: 'userName', searchValue: 'kirk' }],
    }),
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects pull: a search that finds nothing is a failure of that entry and the others are pulled',
    args: PULL,
    files: config({
      alpha_user: [
        byUserName('kirk'),
        byUserName('nobody'),
        byUserName('spock'),
      ],
    }),
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects pull: a failure that --allow-failures forgives',
    args: [...PULL, '--allow-failures'],
    files: config({
      alpha_user: [byUserName('nobody'), byUserName('spock')],
    }),
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects pull: a search that finds two entries is a failure of that entry',
    args: PULL,
    files: config({ alpha_user: [byUserName('two'), byUserName('spock')] }),
    world: [
      found('alpha_user', 'userName', 'two', KIRK, SPOCK),
      found('alpha_user', 'userName', 'spock', SPOCK),
    ],
  },
  {
    // changes in the rewire: one page is read, and an answer that says more remain is a failure
    id: 'service objects pull: an answer with a cookie for more entries',
    args: PULL,
    files: config({ alpha_user: [byUserName('kirk')] }),
    world: [
      {
        method: 'GET',
        path: '_pagedResultsCookie=next',
        body: page([]),
      },
      {
        method: 'GET',
        path: searchPath('alpha_user', 'userName eq "kirk"'),
        body: page([KIRK], 'next'),
      },
    ],
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects pull: a search that the tenant refuses is a failure of that entry and the others are pulled',
    args: PULL,
    files: config({ alpha_user: [byUserName('kirk'), byUserName('spock')] }),
    fake: {
      failRequests: [{ method: 'GET', path: '%22kirk%22' }],
    },
  },
  {
    // changes in the rewire: the value is escaped in the query filter
    id: 'service objects pull: a quote and a backslash in the value of a search',
    args: PULL,
    files: config({
      alpha_user: [
        byUserName('x" or userName pr or "y'),
        byUserName('back\\slash'),
        byUserName('spock'),
      ],
    }),
  },
  {
    // changes in the rewire: such an entry is refused before any request
    id: 'service objects pull: a search field and a field that are not names of properties',
    args: PULL,
    files: config({
      alpha_user: [
        entry('userName pr or userName', 'kirk'),
        entry('userName', 'kirk', { fields: ['userName&_x=1'] }),
        entry('userName', 'spock', { fields: 'userName' }),
      ],
    }),
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects pull: the managed system object types are not searched',
    args: PULL,
    files: config({
      svcacct: [byUserName('kirk')],
      teammember: [byUserName('spock')],
      alpha_user: [byUserName('spock')],
    }),
  },
  {
    // changes in the rewire: refused before any request (before: the tenant was asked for `alpha_user;x`)
    id: 'service objects pull: a type that is not one name is not searched',
    args: PULL,
    files: config({
      '../config': [byUserName('kirk')],
      'alpha_user;x': [byUserName('spock')],
      alpha_user: [byUserName('kirk')],
    }),
  },
  {
    // changes in the rewire: an entry without fields asks for `*` (before: an empty `_fields`)
    id: 'service objects pull: a type that is named like a member of every object',
    args: PULL,
    files: {
      'service-objects.json': `{
  "__proto__": [{ "searchField": "userName", "searchValue": "kirk" }],
  "constructor": [{ "searchField": "userName", "searchValue": "spock" }]
}
`,
    },
  },
  {
    // changes in the rewire: such an entry is refused before any request
    id: 'service objects pull: a search value that is not text, that is empty, and an entry that names none',
    args: PULL,
    files: config({
      alpha_user: [
        entry('userName', 5),
        entry('userName', ''),
        { searchField: 'userName' },
        byUserName('spock'),
      ],
    }),
  },
  {
    // changes in the rewire: it is one failed object and the others are pulled (before: the whole run failed)
    id: 'service objects pull: an entry that is null',
    args: PULL,
    files: config({
      alpha_user: [byUserName('kirk'), null, byUserName('spock')],
    }),
  },
  {
    // changes in the rewire: one failed object of the run, and the types after it are pulled (before: the run stopped at that type)
    id: 'service objects pull: a type whose searches are not a list is a failed object and the other types are pulled',
    args: PULL,
    files: config(ONE_TYPE_NOT_A_LIST),
    world: [...DEFAULT_WORLD, found('bravo_user', 'userName', 'spock', SPOCK)],
  },
  {
    // changes in the rewire: exit code 0, and the types after it are pulled (before: exit code 1, the run stopped at that type)
    id: 'service objects pull: a type whose searches are not a list is a failure that --allow-failures forgives',
    args: [...PULL, '--allow-failures'],
    files: config(ONE_TYPE_NOT_A_LIST),
    world: [...DEFAULT_WORLD, found('bravo_user', 'userName', 'spock', SPOCK)],
  },
  {
    // changes in the rewire: one failed object and no search (before: the text was searched one character at a time)
    id: 'service objects pull: searches of a type that are a text',
    args: [...PULL, '--allow-failures'],
    files: config({ alpha_user: 'ab' }),
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects pull: a config file that is a list',
    args: [...PULL, '--allow-failures'],
    files: config([byUserName('kirk')]),
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects pull: a config file that is null',
    args: [...PULL, '--allow-failures'],
    files: config(null),
  },
  {
    // changes in the rewire: a config file that holds no list of searches for each type is refused (before: a success that did nothing)
    id: 'service objects pull: a config file that is a number',
    args: [...PULL, '--allow-failures'],
    files: config(5),
  },
  {
    id: 'service objects pull: a config file that is not JSON fails whatever --allow-failures says',
    args: [...PULL, '--allow-failures'],
    files: { 'service-objects.json': '{ not json' },
  },
  {
    id: 'service objects pull: a config file that is not there fails whatever --allow-failures says',
    args: [...PULL, '--allow-failures'],
  },
  {
    id: 'service objects pull: a config file without a type, and a type without a search, write nothing',
    args: PULL,
    files: config({ alpha_user: [] }),
  },
  {
    // changes in the rewire: the later one is a failure (before: it was written over the first)
    id: 'service objects pull: two entries with one search value',
    args: PULL,
    files: config({
      alpha_user: [byUserName('kirk'), entry('sn', 'kirk')],
    }),
    world: [
      found('alpha_user', 'userName', 'kirk', KIRK),
      found('alpha_user', 'sn', 'kirk', SPOCK),
    ],
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects pull: two search values that differ in case',
    args: PULL,
    files: config({ alpha_user: [byUserName('kirk'), byUserName('KIRK')] }),
    world: [
      found('alpha_user', 'userName', 'kirk', KIRK),
      found('alpha_user', 'userName', 'KIRK', SPOCK),
    ],
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects pull: two searches that find one object',
    args: PULL,
    files: config({ alpha_user: [byUserName('kirk'), entry('sn', 'Kirk')] }),
    world: [
      found('alpha_user', 'userName', 'kirk', KIRK),
      found('alpha_user', 'sn', 'Kirk', KIRK),
    ],
  },
  {
    // changes in the rewire: the later one is a failure (before: two files of one object)
    id: 'service objects pull: two searches with different file names that find one object',
    args: PULL,
    files: config({
      alpha_user: [byUserName('kirk'), entry('givenName', 'James')],
    }),
    world: [
      found('alpha_user', 'userName', 'kirk', KIRK),
      found('alpha_user', 'givenName', 'James', KIRK),
    ],
  },
  {
    // changes in the rewire: such an entry is refused before any request
    id: 'service objects pull: an entry that cannot be searched for is a failure that --allow-failures forgives',
    args: [...PULL, '--allow-failures'],
    files: config({
      alpha_user: [
        entry('a b', 'kirk'),
        { searchField: 'userName' },
        byUserName('spock'),
      ],
    }),
  },
  {
    // new with the rewire: nothing of the set can be written when -D names a file, and --allow-failures does not allow that
    id: 'service objects pull: a set that cannot be written at all fails whatever --allow-failures says',
    args: [...PULL, '-D', 'afile', '--allow-failures'],
    files: { ...config({ alpha_user: [byUserName('kirk')] }), afile: 'x\n' },
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects pull: a folder that cannot be written fails every object',
    args: PULL,
    files: config({ alpha_user: [byUserName('kirk'), byUserName('spock')] }),
    dirs: ['service-objects'],
    chmod: { 'service-objects': 0o555 },
  },
  {
    // changes in the rewire: a value that leaves no file name is not searched for
    id: 'service objects pull: search values that are paths are file names',
    args: PULL,
    files: config({
      alpha_user: [
        byUserName('../../escape'),
        byUserName('a/b'),
        byUserName('..'),
        byUserName('spock'),
      ],
    }),
    world: [
      found('alpha_user', 'userName', '../../escape', {
        ...KIRK,
        _id: 'e1',
      }),
      found('alpha_user', 'userName', 'a/b', { ...KIRK, _id: 'e2' }),
      found('alpha_user', 'userName', '..', { ...KIRK, _id: 'e3' }),
      found('alpha_user', 'userName', 'spock', SPOCK),
    ],
  },
  {
    // changes in the rewire: a value that leaves no file name is not searched for (the file names are the old ones)
    id: 'service objects pull: the hostile spellings of a search value are one name of a file each, or none',
    args: PULL,
    files: config({ alpha_user: HOSTILE_VALUES.map((v) => byUserName(v)) }),
    world: HOSTILE_WORLD,
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects pull: lone surrogates as search values',
    args: PULL,
    files: config({
      alpha_user: [
        byUserName('\ud800'),
        byUserName('\udc00'),
        byUserName('spock'),
      ],
    }),
  },
  {
    // changes in the rewire: no secret in the clear and no encrypted value is written
    id: 'service objects pull: a property with the name of a secret in the clear, an encrypted value and a placeholder',
    args: PULL,
    files: config({
      alpha_user: [
        byUserName('kirk'),
        byUserName('crypto'),
        byUserName('spock', {
          overrides: { password: '${ZION_PASSWORD}' },
        }),
      ],
    }),
    world: [
      found('alpha_user', 'userName', 'kirk', {
        ...KIRK,
        password: 'sample-clear-value',
      }),
      found('alpha_user', 'userName', 'crypto', {
        ...KIRK,
        _id: 'x1',
        kbaInfo: [{ answer: { $crypto: { type: 'sample' } } }],
      }),
      found('alpha_user', 'userName', 'spock', {
        ...SPOCK,
        password: 'sample-clear-value',
      }),
    ],
  },
  {
    // changes in the rewire: an object that a push would refuse gets no file
    id: 'service objects pull: an object whose id is not one name',
    args: PULL,
    files: config({ alpha_user: [byUserName('kirk'), byUserName('spock')] }),
    world: [
      found('alpha_user', 'userName', 'kirk', { ...KIRK, _id: 'a/b' }),
      found('alpha_user', 'userName', 'spock', SPOCK),
    ],
  },
  {
    // changes in the rewire: a folder that cannot be written fails, also for a file that is there (before: the file was rewritten in place)
    id: 'service objects pull: a folder of a type that cannot be written and holds the file already',
    args: PULL,
    files: {
      ...config({ alpha_user: [byUserName('kirk')] }),
      'service-objects/alpha_user/kirk.json': json({ _id: 'old' }),
    },
    chmod: { 'service-objects/alpha_user': 0o555 },
  },
  {
    // changes in the rewire: the second object is a failure (before: it was written over the file of the other type)
    id: 'service objects pull: a folder of a type that is a link to the folder of another type',
    args: PULL,
    files: config({
      alpha_role: [entry('name', 'kirk')],
      alpha_user: [byUserName('kirk')],
    }),
    world: [
      found('alpha_role', 'name', 'kirk', ROLE),
      found('alpha_user', 'userName', 'kirk', KIRK),
    ],
    dirs: ['service-objects/alpha_role'],
    innerLinks: { 'service-objects/alpha_user': 'service-objects/alpha_role' },
  },
  {
    // changes in the rewire: an answer without an _id that is a text gets no file (before: it was written as answered)
    id: 'service objects pull: answers whose id is not a text',
    args: PULL,
    files: config({
      alpha_user: ['number', 'null', 'object', 'missing', 'empty'].map((v) =>
        byUserName(v)
      ),
    }),
    world: [
      found('alpha_user', 'userName', 'number', { _id: 5 }),
      found('alpha_user', 'userName', 'null', { _id: null }),
      found('alpha_user', 'userName', 'object', { _id: {} }),
      found('alpha_user', 'userName', 'missing', { userName: 'missing' }),
      found('alpha_user', 'userName', 'empty', { _id: '' }),
    ],
  },
  {
    id: 'service objects pull: a file that the pull does not write stays where it is',
    args: PULL,
    files: {
      ...config({ alpha_user: [byUserName('kirk')] }),
      'service-objects/alpha_user/gone.json': json({ _id: 'gone' }),
      'service-objects/alpha_user/kirk.json': json({ _id: 'old' }),
    },
  },
  {
    // changes in the rewire: the link is replaced, not written through
    id: 'service objects pull: the file of an object that is a link out of the tree',
    args: PULL,
    files: config({ alpha_user: [byUserName('kirk')] }),
    outside: { 'outside.json': json({ untouched: true }) },
    links: { 'service-objects/alpha_user/kirk.json': 'outside.json' },
  },
  {
    // changes in the rewire: a failure (before: the file was written into the folder outside)
    id: 'service objects pull: the folder of a type that is a link out of the tree',
    args: PULL,
    files: config({ alpha_user: [byUserName('kirk')] }),
    outside: {
      'out/keep.json': json({ untouched: true }),
      'out/kirk.json': json({ untouched: true }),
    },
    links: { 'service-objects/alpha_user': 'out' },
  },
  {
    id: 'service objects pull: the files are written below -D and the config file is read from the working directory',
    args: [...PULL, '-D', 'tree'],
    files: config({ alpha_user: [byUserName('kirk')] }),
  },
  {
    id: 'service objects pull: a search value that is too long for a file name is shortened',
    args: PULL,
    files: config({ alpha_user: [byUserName('k'.repeat(300))] }),
    world: [found('alpha_user', 'userName', 'k'.repeat(300), KIRK)],
  },
  {
    id: 'service objects pull: a ForgeOps tenant',
    args: PULL,
    deploy: 'forgeops',
    files: config({ user: [byUserName('kirk')] }),
    world: [found('user', 'userName', 'kirk', KIRK)],
  },
  {
    id: 'service objects pull: a tenant that is classic is refused before any request',
    args: PULL,
    deploy: 'classic',
    files: config({ user: [byUserName('kirk')] }),
  },
  {
    id: 'service objects pull: a login that fails fails the command before any search',
    args: PULL,
    files: config({ alpha_user: [byUserName('kirk')] }),
    fake: { failRequests: [{ method: 'POST', path: '/oauth2/access_token' }] },
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// push: service-objects/<type>/<name>.json
// ---------------------------------------------------------------------------------------------------------------------------

/** A file of the tree of a push. */
const objectFile = (type, name, object) => ({
  [`service-objects/${type}/${name}.json`]: json(object),
});

const TREE = {
  ...objectFile('alpha_user', 'kirk', {
    ...KIRK,
    _refProperties: { _id: 'ref', _rev: '1' },
    manager: { _ref: 'x', _refProperties: { _id: 'nested' } },
  }),
  ...objectFile('alpha_user', 'spock', SPOCK),
  ...objectFile('alpha_role', 'Matrix Role', ROLE),
};

/** An object that names an ESV that the tenant does not hold. */
const WITH_ESV = objectFile('alpha_user', 'kirk', {
  _id: 'b1-kirk',
  description: '&{esv.zion-missing}',
});

add(
  {
    // changes in the rewire: the objects of a type are written in the order of their ids (before: of the file names)
    id: 'service objects push: each file is put to its type and id, without the revision and the reference properties of the object',
    args: PUSH,
    files: TREE,
  },
  {
    id: 'service objects push: a placeholder is filled from -E and the env file, also inside a text',
    args: [
      ...PUSH,
      '--env-file',
      'values.env',
      '-E',
      'ZION_PASSWORD=from-flag',
    ],
    files: {
      'values.env': 'ZION_NAME=from-file\nZION_PASSWORD=from-file\n',
      ...objectFile('alpha_user', 'kirk', {
        _id: 'b1-kirk',
        userName: '${ZION_NAME}',
        password: '${ZION_PASSWORD}',
        description: 'before ${ZION_NAME} after',
      }),
    },
  },
  {
    // changes in the rewire: a placeholder inside a text takes its value as it is (before: the file was no longer JSON)
    id: 'service objects push: a value with a quote and a backslash',
    args: [...PUSH, '-E', 'ZION_NAME=a "quoted" \\ value'],
    files: objectFile('alpha_user', 'kirk', {
      _id: 'b1-kirk',
      userName: '${ZION_NAME}',
    }),
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects push: a placeholder without a value',
    args: PUSH,
    files: {
      ...objectFile('alpha_user', 'kirk', {
        _id: 'b1-kirk',
        password: '${NOT_GIVEN}',
      }),
      ...objectFile('alpha_user', 'spock', SPOCK),
    },
  },
  {
    // changes in the rewire: the ESVs that a file names are checked
    id: 'service objects push: a file that names an ESV that the tenant does not hold',
    args: PUSH,
    files: { ...WITH_ESV, ...objectFile('alpha_user', 'spock', SPOCK) },
    fake: { variableStore: [], secrets: [] },
  },
  {
    // changes in the rewire: the option is new on this command
    id: 'service objects push: the same file with --allow-unresolved-esv',
    args: [...PUSH, '--allow-unresolved-esv'],
    files: { ...WITH_ESV, ...objectFile('alpha_user', 'spock', SPOCK) },
    fake: { variableStore: [], secrets: [] },
  },
  {
    // changes in the rewire: the ESVs of the tenant are read for a file that names one
    id: 'service objects push: a file that names an ESV that the tenant holds',
    args: PUSH,
    files: objectFile('alpha_user', 'kirk', {
      _id: 'b1-kirk',
      description: '&{esv.zion.host}',
    }),
    fake: { variableStore: [{ _id: 'esv-zion-host' }], secrets: [] },
  },
  {
    // changes in the rewire: the ESVs that a file names are checked
    id: 'service objects push: --allow-failures does not write a file that names an ESV that the tenant does not hold',
    args: [...PUSH, '--allow-failures'],
    files: { ...WITH_ESV, ...objectFile('alpha_user', 'spock', SPOCK) },
    fake: { variableStore: [], secrets: [] },
  },
  {
    // changes in the rewire: a failure, whatever --allow-failures says (before: its files were pushed)
    id: 'service objects push: service-objects that is a link out of the tree',
    args: [...PUSH, '--allow-failures'],
    outside: { 'out/alpha_user/outside.json': json({ _id: 'outside' }) },
    links: { 'service-objects': 'out' },
  },
  {
    // changes in the rewire: only `.json` files are read (before: every file of the folder)
    id: 'service objects push: a file whose name does not end in .json',
    args: PUSH,
    files: {
      'service-objects/alpha_user/kirk.JSON': json(KIRK),
      'service-objects/alpha_user/spock': json(SPOCK),
    },
  },
  {
    // changes in the rewire: refused (before: written to `alpha_user;x`)
    id: 'service objects push: a folder of a type whose name is not one name',
    args: PUSH,
    files: {
      ...objectFile('alpha_user;x', 'kirk', KIRK),
      ...objectFile('alpha_user', 'spock', SPOCK),
    },
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects push: a file that starts with a byte order mark and has carriage returns',
    args: PUSH,
    files: {
      'service-objects/alpha_user/kirk.json': `\ufeff${json(KIRK).replace(/\n/g, '\r\n')}`,
    },
  },
  {
    id: 'service objects push: no service-objects folder fails',
    args: PUSH,
  },
  {
    id: 'service objects push: no service-objects folder fails whatever --allow-failures says',
    args: [...PUSH, '--allow-failures'],
  },
  {
    // new with the rewire: on a disk that ignores case such a folder was read before; the reader of the command
    // line refuses it since https://github.com/rockcarver/frodo-lib/pull/1485, on every disk
    id: 'service objects push: a folder that is spelled in another case is refused, whatever --allow-failures says',
    args: [...PUSH, '--allow-failures'],
    files: {
      'Service-Objects/alpha_user/spock.json': json(SPOCK),
    },
  },
  {
    id: 'service objects push: an empty service-objects folder is a success',
    args: PUSH,
    dirs: ['service-objects'],
  },
  {
    id: 'service objects push: a folder of a type without a file is a success',
    args: PUSH,
    dirs: ['service-objects/alpha_user'],
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects push: service-objects that is a file',
    args: [...PUSH, '--allow-failures'],
    files: { 'service-objects': 'not a folder\n' },
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects push: a file that is not JSON fails alone',
    args: PUSH,
    files: {
      'service-objects/alpha_user/broken.json': '{ not json',
      ...objectFile('alpha_user', 'spock', SPOCK),
    },
  },
  {
    // changes in the rewire: the objects of a type are written in the order of their ids
    id: 'service objects push: a write that the tenant refuses fails alone',
    args: PUSH,
    files: TREE,
    fake: { failRequests: [{ method: 'PUT', path: '/a2-spock' }] },
  },
  {
    // changes in the rewire: the objects of a type are written in the order of their ids
    id: 'service objects push: a write that fails is a failure that --allow-failures forgives',
    args: [...PUSH, '--allow-failures'],
    files: TREE,
    fake: { failRequests: [{ method: 'PUT', path: '/a2-spock' }] },
  },
  {
    // changes in the rewire: the objects of a type are written in the order of their ids (before: of the file names)
    id: 'service objects push: the id is the one that the file holds, not the name of the file',
    args: PUSH,
    files: {
      ...objectFile('alpha_user', 'aaa', { _id: 'z9', userName: 'zion' }),
      ...objectFile('alpha_user', 'zzz', { _id: 'a1', userName: 'matrix' }),
    },
  },
  {
    // changes in the rewire: an _id that is not a text is refused (before: it was put into the path of the request)
    id: 'service objects push: files whose id is not a text',
    args: PUSH,
    files: {
      ...objectFile('alpha_user', 'a-number', { _id: 5 }),
      ...objectFile('alpha_user', 'b-true', { _id: true }),
      ...objectFile('alpha_user', 'c-list', { _id: ['x'] }),
      ...objectFile('alpha_user', 'd-object', { _id: {} }),
    },
  },
  {
    // changes in the rewire: refused (before: the value of the member name replaced the id, and that object was written)
    id: 'service objects push: a placeholder in a member name that changes the id',
    args: [...PUSH, '-E', 'MEMBER=_id'],
    files: {
      'service-objects/alpha_user/kirk.json': `{ "_id": "kirk", "\${MEMBER}": "victim" }\n`,
    },
  },
  {
    // changed with frodo-lib 5.0.0-90: a value without quotes is filled and sent as one JSON value, as before the rewire (from
    // the rewire to that version such a file was refused)
    id: 'service objects push: a placeholder that stands for a whole value, without quotes',
    args: [...PUSH, '-E', 'COUNT=5'],
    files: {
      'service-objects/alpha_user/kirk.json': `{ "_id": "b1-kirk", "count": \${COUNT} }\n`,
      ...objectFile('alpha_user', 'spock', SPOCK),
    },
  },
  {
    // changes in the rewire: such a file name is refused (before: the file was pushed)
    id: 'service objects push: a file whose name holds a backslash or a line break',
    args: PUSH,
    files: {
      'service-objects/alpha_user/k\\x.json': json(KIRK),
      'service-objects/alpha_user/s\nx.json': json(SPOCK),
    },
  },
  {
    // changes in the rewire: refused (before: written to `.../undefined`)
    id: 'service objects push: a file without an id',
    args: PUSH,
    files: {
      ...objectFile('alpha_user', 'kirk', { userName: 'kirk' }),
      ...objectFile('alpha_user', 'spock', SPOCK),
    },
  },
  {
    // changes in the rewire: the later one is a failure (before: both were written)
    id: 'service objects push: two files with one id',
    args: PUSH,
    files: {
      ...objectFile('alpha_user', 'spock', SPOCK),
      ...objectFile('alpha_user', 'spock-copy', { ...SPOCK, sn: 'Copy' }),
    },
  },
  {
    // changes in the rewire: refused before any request (before: sent, unless the request layer refused it)
    id: 'service objects push: an id that is not one name',
    args: PUSH,
    files: {
      ...objectFile('alpha_user', 'a', { _id: '../../config/x' }),
      ...objectFile('alpha_user', 'b', { _id: 'b?_action=x' }),
      ...objectFile('alpha_user', 'c', SPOCK),
    },
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects push: the managed system object types are not written',
    args: PUSH,
    files: {
      ...objectFile('svcacct', 'x', { _id: 'x' }),
      ...objectFile('teammember', 'y', { _id: 'y' }),
      ...objectFile('alpha_user', 'spock', SPOCK),
    },
  },
  {
    // changes in the rewire: only `.json` files of the folder of a type are read (before: the others failed)
    id: 'service objects push: files that are no object of a type',
    args: PUSH,
    files: {
      'service-objects/.DS_Store': 'junk',
      'service-objects/alpha_user/.DS_Store': 'junk',
      'service-objects/alpha_user/notes.txt': 'notes',
      'service-objects/alpha_user/below/deeper.json': json({ _id: 'deeper' }),
      ...objectFile('alpha_user', 'spock', SPOCK),
    },
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects push: a JSON file that lies in no folder of a type',
    args: PUSH,
    files: {
      'service-objects/loose.json': json({ _id: 'loose' }),
      ...objectFile('alpha_user', 'spock', SPOCK),
    },
  },
  {
    // changes in the rewire: a failure (before: its files were pushed)
    id: 'service objects push: a folder of a type that is a link out of the tree',
    args: PUSH,
    files: objectFile('alpha_user', 'spock', SPOCK),
    outside: { 'out/outside.json': json({ _id: 'outside' }) },
    links: { 'service-objects/alpha_role': 'out' },
  },
  {
    // changes in the rewire (the printed words only)
    id: 'service objects push: a folder of a type that is a link that leads nowhere',
    args: PUSH,
    files: objectFile('alpha_user', 'spock', SPOCK),
    links: { 'service-objects/alpha_role': 'nowhere' },
  },
  {
    id: 'service objects push: a folder of a type that is a link to a folder inside the tree',
    args: PUSH,
    files: {
      'kept/matrix.json': json(ROLE),
      ...objectFile('alpha_user', 'spock', SPOCK),
    },
    innerLinks: { 'service-objects/alpha_role': 'kept' },
  },
  {
    // changes in the rewire: a failure (before: the file at its end was pushed)
    id: 'service objects push: a file that is a link out of the tree',
    args: PUSH,
    files: objectFile('alpha_user', 'spock', SPOCK),
    outside: { 'outside.json': json({ _id: 'outside' }) },
    links: { 'service-objects/alpha_user/linked.json': 'outside.json' },
  },
  {
    id: 'service objects push: a ForgeOps tenant',
    args: PUSH,
    deploy: 'forgeops',
    files: objectFile('user', 'kirk', KIRK),
  },
  {
    id: 'service objects push: a login that fails fails the command before any write',
    args: PUSH,
    files: objectFile('alpha_user', 'spock', SPOCK),
    fake: { failRequests: [{ method: 'POST', path: '/oauth2/access_token' }] },
  }
);

defineTypeTable(
  'config pull and push of the service objects',
  SCENARIOS,
  (scenario) => ({
    answerRequests: [...(scenario.world ?? DEFAULT_WORLD), ...NOTHING_ELSE],
    acceptWrites: true,
  }),
  { controls: true }
);
