import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * `config pull variables` and `config push variables`, driven as the real CLI of this checkout against a fake tenant (the table
 * runner is `test/utils/ConfigTypeTable.js`; read its head for what a scenario may say and what the snapshot holds). A scenario is
 * one run of one command: its snapshot holds the exit code, the requests that reached the tenant in the order in which they
 * arrived (login left out), the bodies of the writes, the files that the run wrote, and what the command printed.
 *
 * The scenarios were recorded on the code that existed before the library's file-set functions of this type were used (the base
 * commit of the pull request that added this file). The pull request that moves the type onto the library re-records the rows that
 * change, and says in its message why each changes; the difference between the snapshot of that commit and the one before it is the
 * differential of the move. A comment `changes in the rewire` above a scenario names the rows that are expected to change, with the
 * reason. The requests, the bodies and the files of the other rows must stay as they are, byte for byte; their printed text moves
 * only where the library says a thing in its own words, and where the push of variables prints a count of the pushed variables
 * instead of one line for each, so that the printed text of every row that pushes a variable moves too.
 *
 * The tenant is a Cloud tenant whose environment variables the fake holds as a store (`variableStore`): the list, a read of one, a
 * `PUT` (which stores the value and answers the variable with `loaded: false`, as a tenant does for a value that is not applied yet)
 * and the description action. The request log shows every request and every body. All names and values are sample data.
 */

const b64 = (text) => Buffer.from(text).toString('base64');
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** A variable as the tenant holds it (the list and a read of one answer it as it is). */
const held = (id, extra = {}) => ({
  _id: id,
  description: `the variable ${id}`,
  expressionType: 'string',
  valueBase64: b64(`value of ${id}`),
  loaded: true,
  lastChangedBy: 'zion-service-account',
  lastChangeDate: '2025-01-15T10:30:00.000Z',
  ...extra,
});

/** What the tenant holds by default: a text and a number. */
const defaultWorld = () => [
  held('esv-zion-url', { valueBase64: b64('https://zion.example.com') }),
  held('esv-matrix-count', {
    expressionType: 'int',
    valueBase64: b64('7'),
    lastChangeDate: '2025-02-01T08:00:00.000Z',
  }),
];

/** The file of a variable in the tree of a push: `esvs/variables/<name>.json`. */
const variableFile = (name, file) => ({
  [`esvs/variables/${name}.json`]: json(file),
});

/** The content of a file that a pull wrote (or that a push reads): the placeholder holds the value. */
const fileOf = (id, extra = {}) => ({
  _id: id,
  description: `the variable ${id}`,
  expressionType: 'string',
  valueBase64: `\${${id.toUpperCase().replace(/-/g, '_')}}`,
  ...extra,
});

/** The id of 300 characters, and the name that a pull gives the file of it (the name that the row of the pull holds). */
const LONG_ID = 'n'.repeat(300);
const LONG_NAME = `${'n'.repeat(241)}~cd5124b3`;

const SCENARIOS = [];
const add = (...scenarios) => SCENARIOS.push(...scenarios);

// ---------------------------------------------------------------------------------------------------------------------------
// pull: esvs/variables/<id>.json
// ---------------------------------------------------------------------------------------------------------------------------
add(
  {
    id: 'variables pull: two variables are written and one request is sent',
    args: ['pull', 'variables'],
  },
  {
    id: 'variables pull: a description that holds a placeholder is escaped',
    args: ['pull', 'variables'],
    world: [
      held('esv-zion-url', {
        description: 'uses ${HOST} and \\${KEEP} and a "quote"',
      }),
    ],
  },
  {
    // changes in the rewire: a variable without a description gets a file (the old code throws on it)
    id: 'variables pull: a variable without a description fails and the others are written',
    args: ['pull', 'variables'],
    world: [
      held('esv-matrix-count'),
      held('esv-zion-url', { description: undefined }),
    ],
  },
  {
    // changes in the rewire: the folder esvs/variables is owned also when the tenant holds no variable
    id: 'variables pull: a tenant without variables writes nothing',
    args: ['pull', 'variables'],
    world: [],
  },
  {
    id: 'variables pull: -i writes the one variable, from the one list',
    args: ['pull', 'variables', '-i', 'esv-matrix-count'],
  },
  {
    id: 'variables pull: -i that no variable has fails and writes nothing',
    args: ['pull', 'variables', '-i', 'esv-nobody'],
  },
  {
    id: 'variables pull: -r reports as CSV and writes no file',
    args: ['pull', 'variables', '-r'],
    world: [
      held('esv-zion-url', { description: 'one, two and "three"' }),
      held('esv-matrix-count', {
        description: 'two\nlines',
        expressionType: 'int',
        valueBase64: b64('7'),
      }),
      held('esv-no-date', { lastChangeDate: undefined }),
    ],
  },
  {
    id: 'variables pull: -r with -i reports the one variable',
    args: ['pull', 'variables', '-r', '-i', 'esv-zion-url'],
  },
  {
    // changes in the rewire: the dump reads the list a second time (the pull holds no value), so two reads of the list
    id: 'variables pull: --dump prints the values quoted for a shell, and the files hold placeholders only',
    args: ['pull', 'variables', '--dump'],
    world: [
      held('esv-a-plain', { valueBase64: b64('plain value') }),
      held('esv-b-quote', { valueBase64: b64("it's a 'quoted' word") }),
      held('esv-c-shell', { valueBase64: b64('$HOME `id` $(id) "x"') }),
      held('esv-d-lines', { valueBase64: b64('two\nlines') }),
      held('esv-e-empty', { valueBase64: '' }),
    ],
  },
  {
    // changes in the rewire: the dump reads the list a second time
    id: 'variables pull: --dump with -i dumps the one variable',
    args: ['pull', 'variables', '--dump', '-i', 'esv-zion-url'],
  },
  {
    id: 'variables pull: -r and --dump cannot be combined',
    args: ['pull', 'variables', '-r', '--dump'],
    // the usage text that follows the error is not pinned here: the -h snapshots hold it
    focus: { words: '^error: option' },
  },
  {
    id: 'variables pull: a list that cannot be read fails and writes nothing',
    args: ['pull', 'variables'],
    fake: { failRequests: [{ method: 'GET', path: '/environment/variables' }] },
  },
  {
    // changes in the rewire: the answer is refused in the words of the library
    id: 'variables pull: an answer without a list is an error and never an empty set',
    args: ['pull', 'variables'],
    fake: {
      answerRequests: [
        { method: 'GET', path: '/environment/variables', body: {} },
      ],
    },
  },
  {
    id: 'variables pull: a folder that cannot be written fails every variable',
    args: ['pull', 'variables'],
    dirs: ['esvs/variables'],
    chmod: { 'esvs/variables': 0o555 },
  },
  {
    id: 'variables pull: --allow-failures names the variables that could not be written and succeeds',
    args: ['pull', 'variables', '--allow-failures'],
    dirs: ['esvs/variables'],
    chmod: { 'esvs/variables': 0o555 },
  },
  {
    // changes in the rewire: an id that is not a name of its own is a finding of the pull (long names follow the checksum rule)
    id: 'variables pull: ids that hold a path or leave no name fail and the others are written',
    args: ['pull', 'variables'],
    world: [
      held('../x'),
      held('a/b'),
      held('a\\b'),
      held('/etc/x'),
      held('..'),
      held('.'),
      held(''),
      held('esv-ok'),
    ],
  },
  {
    id: 'variables pull: a long id is shortened, ids that differ in case are a pair',
    args: ['pull', 'variables'],
    world: [held(LONG_ID), held('esv-a'), held('ESV-A')],
  },
  {
    // changes in the rewire: an id whose placeholder is not made of letters, digits and underscores is a finding, never a file
    id: 'variables pull: the placeholder is the id in capitals with dashes turned into underscores',
    args: ['pull', 'variables'],
    world: [
      held('esv-a.b'),
      held('esv a'),
      held('esv-${x}'),
      held('esv-line\nbreak'),
    ],
  },
  {
    id: 'variables pull: a tenant that is not a Cloud tenant is refused before any request',
    args: ['pull', 'variables'],
    deploy: 'forgeops',
    world: [],
  },
  {
    id: 'variables pull: a login that fails fails the command before any request',
    args: ['pull', 'variables'],
    world: [],
    fake: { failRequests: [{ method: 'POST', path: '/oauth2/access_token' }] },
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// push: esvs/variables/<name>.json
// ---------------------------------------------------------------------------------------------------------------------------
const ZION_URL = 'https://zion.example.com';
add(
  {
    id: 'variables push: a new variable is read, then created',
    args: ['push', 'variables', '-E', `ESV_ZION_URL=${ZION_URL}`],
    files: variableFile('esv-zion-url', fileOf('esv-zion-url')),
    world: [],
  },
  {
    // changes in the rewire: the lines unchanged, updated and pending restart go, and the read of the variable list with them; a count of the pushed variables is printed
    id: 'variables push: a variable that the tenant holds as it is sends no PUT',
    args: ['push', 'variables', '-E', `ESV_ZION_URL=${ZION_URL}`],
    files: variableFile('esv-zion-url', fileOf('esv-zion-url')),
    world: [
      held('esv-zion-url', {
        description: 'the variable esv-zion-url',
        valueBase64: b64(ZION_URL),
      }),
    ],
  },
  {
    // changes in the rewire: the lines unchanged, updated and pending restart go; a count of the pushed variables is printed
    id: 'variables push: a changed value is read, then pushed with a PUT',
    args: ['push', 'variables', '-E', `ESV_ZION_URL=${ZION_URL}`],
    files: variableFile('esv-zion-url', fileOf('esv-zion-url')),
    world: [held('esv-zion-url'), held('esv-matrix-count')],
  },
  {
    // changes in the rewire: the lines unchanged, updated and pending restart go, and the read of the variable list with them
    id: 'variables push: an unchanged variable is listed as unchanged, and a variable of the tenant without a file as pending restart',
    args: ['push', 'variables', '-E', `ESV_ZION_URL=${ZION_URL}`],
    files: variableFile('esv-zion-url', fileOf('esv-zion-url')),
    world: [
      held('esv-zion-url', {
        description: 'the variable esv-zion-url',
        valueBase64: b64(ZION_URL),
      }),
      held('esv-matrix-count', { loaded: false }),
    ],
  },
  {
    id: 'variables push: -F sends the PUT without reading the variable',
    args: ['push', 'variables', '-F', '-E', `ESV_ZION_URL=${ZION_URL}`],
    files: variableFile('esv-zion-url', fileOf('esv-zion-url')),
    world: [
      held('esv-zion-url', {
        description: 'the variable esv-zion-url',
        valueBase64: b64(ZION_URL),
      }),
    ],
  },
  {
    id: 'variables push: -i pushes the one file that has the id as its name',
    args: ['push', 'variables', '-i', 'esv-zion-url', '-E', 'ESV_ZION_URL=a'],
    files: {
      ...variableFile('esv-zion-url', fileOf('esv-zion-url')),
      ...variableFile('esv-matrix-count', fileOf('esv-matrix-count')),
    },
    world: [],
  },
  {
    id: 'variables push: -i that names no file fails and sends nothing',
    args: ['push', 'variables', '-i', 'esv-nobody'],
    files: variableFile('esv-zion-url', fileOf('esv-zion-url')),
    world: [],
  },
  {
    id: 'variables push: -i that is a path names no file, and no file above the folder is read',
    args: ['push', 'variables', '-i', '../x'],
    files: {
      ...variableFile('esv-zion-url', fileOf('esv-zion-url')),
      'esvs/x.json': json(fileOf('esv-decoy')),
    },
    world: [],
  },
  {
    // may change in the rewire: the library words the error of a file that cannot be read
    id: 'variables push: -i with a file that cannot be read fails the command with the error of that file',
    args: ['push', 'variables', '-i', 'esv-a'],
    files: { 'esvs/variables/esv-a.json': '{ not json' },
    world: [],
  },
  {
    // changes in the rewire: the library selects the variable by its id, so the file that the pull named after a long id is found
    id: 'variables push: -i is compared with the name of the file, so the file of a long id is not found',
    args: ['push', 'variables', '-i', LONG_ID],
    files: variableFile(
      LONG_NAME,
      fileOf(LONG_ID, { description: 'd', valueBase64: 'x' })
    ),
    world: [],
  },
  {
    id: 'variables push: the value of a placeholder comes from -E, then --env-file, then the environment of the process (the one that only the process holds is filled from it)',
    args: [
      'push',
      'variables',
      '--env-file',
      'values.env',
      '-E',
      'ESV_B_FLAG=b-from-flag',
    ],
    files: {
      ...variableFile('esv-a-both', fileOf('esv-a-both')),
      ...variableFile('esv-b-flag', fileOf('esv-b-flag')),
      ...variableFile('esv-c-file', fileOf('esv-c-file')),
      ...variableFile('esv-d-process', fileOf('esv-d-process')),
      'values.env':
        'ESV_A_BOTH=a-from-file\nESV_B_FLAG=b-from-file\nESV_C_FILE=c-from-file\n',
    },
    env: { ESV_A_BOTH: 'a-from-process', ESV_D_PROCESS: 'd-from-process' },
    world: [],
  },
  {
    // changes in the rewire: the read of the variable list, that only the lines unchanged and pending restart use, goes (the push prints a count)
    id: 'variables push: a placeholder without a value fails that file and the others are pushed',
    args: ['push', 'variables', '-E', 'ESV_B_FLAG=from-flag'],
    files: {
      ...variableFile('esv-a-missing', fileOf('esv-a-missing')),
      ...variableFile('esv-b-flag', fileOf('esv-b-flag')),
    },
    world: [],
  },
  {
    // changes in the rewire: the ids are pushed in id order, esv-a before esv-a-2 (today: the order of the file names)
    id: 'variables push: the files are pushed in the order of their names',
    args: ['push', 'variables', '-E', 'ESV_A=one', '-E', 'ESV_A_2=two'],
    files: {
      ...variableFile('esv-a', fileOf('esv-a')),
      ...variableFile('esv-a-2', fileOf('esv-a-2')),
    },
    world: [],
  },
  {
    id: 'variables push: a PUT that fails does not stop the others, and the command fails',
    args: ['push', 'variables', '-E', 'ESV_A=one', '-E', 'ESV_B=two'],
    files: {
      ...variableFile('esv-a', fileOf('esv-a')),
      ...variableFile('esv-b', fileOf('esv-b')),
    },
    world: [],
    fake: {
      failRequests: [{ method: 'PUT', path: '/environment/variables/esv-a' }],
    },
  },
  {
    id: 'variables push: --allow-failures names the variable that could not be pushed and succeeds',
    args: [
      'push',
      'variables',
      '--allow-failures',
      '-E',
      'ESV_A=one',
      '-E',
      'ESV_B=two',
    ],
    files: {
      ...variableFile('esv-a', fileOf('esv-a')),
      ...variableFile('esv-b', fileOf('esv-b')),
    },
    world: [],
    fake: {
      failRequests: [{ method: 'PUT', path: '/environment/variables/esv-a' }],
    },
  },
  {
    id: 'variables push: no folder esvs/variables fails',
    args: ['push', 'variables'],
    world: [],
  },
  {
    id: 'variables push: a folder without variable files fails',
    args: ['push', 'variables'],
    dirs: ['esvs/variables'],
    files: { 'esvs/variables/readme.txt': 'not a variable' },
    world: [],
  },
  {
    // changes in the rewire: the read of the variable list, that only the lines unchanged and pending restart use, goes (the push prints a count)
    id: 'variables push: a file that is not JSON fails alone, the extension is read in any case',
    args: ['push', 'variables', '-E', 'ESV_B=two'],
    files: {
      'esvs/variables/esv-a.json': '{ not json',
      'esvs/variables/ESV-B.JSON': json(fileOf('esv-b')),
      'esvs/variables/notes.txt': 'ignored',
    },
    world: [],
  },
  {
    // changes in the rewire: the read of the variable list, that only the lines unchanged and pending restart use, goes (the push prints a count)
    id: 'variables push: an empty value and no description sends nothing',
    args: ['push', 'variables'],
    files: variableFile(
      'esv-zion-url',
      fileOf('esv-zion-url', { description: '', valueBase64: '' })
    ),
    world: [held('esv-zion-url')],
  },
  {
    id: 'variables push: an empty value and a description sets the description only',
    args: ['push', 'variables'],
    files: variableFile(
      'esv-zion-url',
      fileOf('esv-zion-url', { description: 'a new text', valueBase64: '' })
    ),
    world: [held('esv-zion-url')],
  },
  {
    // changes in the rewire: the guard of the placeholders of ESVs reads the variables of the tenant first and refuses a file that names an ESV that the tenant does not hold, unless --allow-unresolved-esv is given
    id: 'variables push: a description that names an ESV that the tenant does not hold is pushed as it is',
    args: ['push', 'variables', '-E', 'ESV_ZION_URL=a'],
    files: variableFile(
      'esv-zion-url',
      fileOf('esv-zion-url', { description: 'uses &{esv.not-there}' })
    ),
    world: [],
  },
  {
    id: 'variables push: a file without a type is pushed as a string',
    args: ['push', 'variables', '-E', 'ESV_ZION_URL=a'],
    files: variableFile(
      'esv-zion-url',
      fileOf('esv-zion-url', { expressionType: undefined })
    ),
    world: [],
  },
  {
    id: 'variables push: a value is encoded as it is, whatever text it holds',
    args: [
      'push',
      'variables',
      '-E',
      "ESV_A=ünï it's two words, 100% $HOME",
      '-E',
      'ESV_B=7',
    ],
    files: {
      ...variableFile('esv-a', fileOf('esv-a')),
      ...variableFile('esv-b', fileOf('esv-b', { expressionType: 'int' })),
    },
    world: [],
  },
  {
    // may change in the rewire: the library fills the placeholders of a file set itself
    // changes in the rewire: the read of the variable list, that only the lines unchanged and pending restart use, goes (the push prints a count)
    id: 'variables push: a value with a double quote breaks the file that holds its placeholder',
    args: [
      'push',
      'variables',
      '-E',
      'ESV_A=a "quoted" word',
      '-E',
      'ESV_B=two',
    ],
    files: {
      ...variableFile('esv-a', fileOf('esv-a')),
      ...variableFile('esv-b', fileOf('esv-b')),
    },
    world: [],
  },
  {
    id: 'variables push: the id is the one in the file, never the name of the file',
    args: ['push', 'variables', '-E', 'ESV_THE_ID=a'],
    files: variableFile('some-other-name', fileOf('esv-the-id')),
    world: [],
  },
  {
    // changes in the rewire: a file without an id is refused (today it is pushed to a variable named undefined)
    id: 'variables push: a file without an id is pushed as undefined',
    args: ['push', 'variables', '-E', 'ESV_A=a'],
    files: variableFile('esv-a', {
      description: 'no id',
      expressionType: 'string',
      valueBase64: '${ESV_A}',
    }),
    world: [],
  },
  {
    // changes in the rewire: an id that is not a request-safe name is refused (today nothing is imported, no request is sent and the command succeeds)
    id: 'variables push: a file whose id is __proto__ imports nothing and the command succeeds',
    args: ['push', 'variables'],
    files: variableFile(
      'esv-a',
      fileOf('esv-a', { _id: '__proto__', valueBase64: 'x' })
    ),
    world: [],
  },
  {
    // changes in the rewire: an id that is not a request-safe name is refused before any request (today the library refuses a dot segment and a fragment, and sends a slash and a query)
    id: 'variables push: an id with a dot segment, a fragment or a control character is refused by the library, an id with a slash, a query or the name constructor is sent',
    args: ['push', 'variables', '-E', 'V=a'],
    files: {
      ...variableFile('p1', fileOf('../x', { valueBase64: '${V}' })),
      ...variableFile('p2', fileOf('a/b', { valueBase64: '${V}' })),
      ...variableFile('p3', fileOf('x?y=1', { valueBase64: '${V}' })),
      ...variableFile('p4', fileOf('x#y', { valueBase64: '${V}' })),
      ...variableFile('p5', fileOf('constructor', { valueBase64: '${V}' })),
      ...variableFile('p6', fileOf('esv-a\nb', { valueBase64: '${V}' })),
    },
    world: [],
  },
  {
    id: 'variables push: a tenant that is not a Cloud tenant is refused before any request',
    args: ['push', 'variables'],
    deploy: 'forgeops',
    world: [],
  },
  {
    id: 'variables push: a login that fails fails the command before any request',
    args: ['push', 'variables'],
    world: [],
    fake: { failRequests: [{ method: 'POST', path: '/oauth2/access_token' }] },
  }
);

defineTypeTable(
  'config pull and push of the variables against a fake tenant',
  SCENARIOS,
  (scenario) => ({ variableStore: scenario.world ?? defaultWorld() })
);
