import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * `config pull variables` and `config push variables`, driven as the real CLI of this checkout against a fake tenant (the table
 * runner is `test/utils/ConfigTypeTable.js`; read its head for what a scenario may say and what the snapshot holds). A scenario is
 * one run of one command: its snapshot holds the exit code, the requests that reached the tenant in the order in which they
 * arrived (login left out), the bodies of the writes, the files that the run wrote, and what the command printed.
 *
 * The scenarios were recorded on the code that existed before the library's file-set functions of this type were used, and the
 * rows that changed when the commands moved onto them were recorded again: the difference between the two snapshots is the
 * differential of the move. A comment `changed in the move` above a scenario gives the reason. The requests, the bodies and the
 * files of the other rows are those of the old code, byte for byte; their printed text moved only where the library says a thing
 * in its own words, and where the push of variables prints a count of the pushed variables instead of one line for each.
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
    // changed in the move: a variable without a description gets a file (the old code threw on it)
    id: 'variables pull: a variable without a description is written like the others',
    args: ['pull', 'variables'],
    world: [
      held('esv-matrix-count'),
      held('esv-zion-url', { description: undefined }),
    ],
  },
  {
    // changed in the move: the folder esvs/variables is owned also when the tenant holds no variable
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
    // changed in the move: the dump reads the values (`readVariables`) apart from the pull, which holds none, so two reads of the list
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
    // changed in the move: the dump holds the variables whose file was written and no other
    id: 'variables pull: --dump prints no value of a variable that is not written',
    args: ['pull', 'variables', '--dump'],
    world: [held('esv-a'), held('esv-b.c'), held('esv-d', { _id: '../x' })],
  },
  {
    // changed in the move: the dump reads the list a second time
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
    // changed in the move: the link is replaced by the file (the old code wrote through it)
    id: 'variables pull: a link at the place of a file is replaced and never written through',
    args: ['pull', 'variables', '-i', 'esv-zion-url'],
    links: { 'esvs/variables/esv-zion-url.json': 'keep.json' },
    outside: { 'keep.json': 'kept\n' },
  },
  {
    // changed in the move: a variable whose placeholder cannot be filled is refused (the old code wrote its file)
    id: 'variables pull: --allow-failures names a variable that is refused and succeeds',
    args: ['pull', 'variables', '--allow-failures'],
    world: [held('esv-a'), held('esv-b.c')],
  },
  {
    id: 'variables pull: -i that no variable has fails whatever --allow-failures says',
    args: ['pull', 'variables', '--allow-failures', '-i', 'esv-nobody'],
  },
  {
    id: 'variables pull: --dump -i of an id that no variable has sends one request',
    args: ['pull', 'variables', '--dump', '-i', 'esv-nobody'],
  },
  {
    // changed in the move: the dump reads the values apart from the pull, so two reads of the list
    id: 'variables pull: --dump prints no value of a variable whose file cannot be written',
    args: ['pull', 'variables', '--dump', '--allow-failures'],
    dirs: ['esvs/variables'],
    chmod: { 'esvs/variables': 0o555 },
  },
  {
    id: 'variables pull: a list that cannot be read fails and writes nothing',
    args: ['pull', 'variables'],
    fake: { failRequests: [{ method: 'GET', path: '/environment/variables' }] },
  },
  {
    // changed in the move: the answer is refused in the words of the library
    id: 'variables pull: an answer without a list is an error and never an empty set',
    args: ['pull', 'variables'],
    fake: {
      answerRequests: [
        { method: 'GET', path: '/environment/variables', body: {} },
      ],
    },
  },
  {
    id: 'variables pull: a list that cannot be read fails whatever --allow-failures says',
    args: ['pull', 'variables', '--allow-failures'],
    fake: { failRequests: [{ method: 'GET', path: '/environment/variables' }] },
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
    // changed in the move: an id that is not a name of its own is a finding of the pull (long names follow the checksum rule)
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
    // changed in the move: two ids that differ in case have one placeholder, and the one that sorts first keeps it, in whatever
    // order the tenant answered (the old code kept the first of the answer)
    id: 'variables pull: a long id is shortened, ids that differ in case are a pair',
    args: ['pull', 'variables'],
    world: [held(LONG_ID), held('esv-a'), held('ESV-A')],
  },
  {
    // changed in the move: an id whose placeholder is not made of letters, digits and underscores is a finding, never a file
    id: 'variables pull: an id whose placeholder cannot be filled is a finding, never a file',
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
    // changed in the move: the lines unchanged, updated and pending restart go, and the read of the variable list with them; a count of the pushed variables is printed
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
    // changed in the move: the lines unchanged, updated and pending restart go; a count of the pushed variables is printed
    id: 'variables push: a changed value is read, then pushed with a PUT',
    args: ['push', 'variables', '-E', `ESV_ZION_URL=${ZION_URL}`],
    files: variableFile('esv-zion-url', fileOf('esv-zion-url')),
    world: [held('esv-zion-url'), held('esv-matrix-count')],
  },
  {
    // changed in the move: the lines unchanged, updated and pending restart go, and the read of the variable list with them
    id: 'variables push: a variable of the tenant without a file is neither read nor listed',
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
    // the library words the error of a file that cannot be read
    id: 'variables push: -i with a file that cannot be read fails the command with the error of that file',
    args: ['push', 'variables', '-i', 'esv-a'],
    files: { 'esvs/variables/esv-a.json': '{ not json' },
    world: [],
  },
  {
    // changed in the move: the library selects the variable by its id, so the file that the pull named after a long id is found
    id: 'variables push: -i is compared with the id that a file holds, so the file of a long id is found',
    args: ['push', 'variables', '-i', LONG_ID],
    files: variableFile(
      LONG_NAME,
      fileOf(LONG_ID, { description: 'd', valueBase64: 'x' })
    ),
    world: [],
  },
  {
    // a selection that no file holds, when every file can be used
    id: 'variables push: -i that no file holds says so and fails, whatever --allow-failures says',
    args: [
      'push',
      'variables',
      '--allow-failures',
      '-i',
      'esv-nobody',
      '-E',
      'ESV_ZION_URL=a',
    ],
    files: variableFile('esv-zion-url', fileOf('esv-zion-url')),
    world: [],
  },
  {
    id: 'variables push: -i with a variable that cannot be written fails although --allow-failures is given',
    exit: 1,
    args: [
      'push',
      'variables',
      '--allow-failures',
      '-i',
      'esv-a',
      '-E',
      'ESV_A=one',
    ],
    files: variableFile('esv-a', fileOf('esv-a')),
    world: [],
    fake: {
      failRequests: [{ method: 'PUT', path: '/environment/variables/esv-a' }],
    },
  },
  {
    // changed in the move: a type that is not a text is refused before any request (the old code sent it and succeeded)
    id: 'variables push: -i with a file that cannot be used fails the command whatever --allow-failures says',
    args: [
      'push',
      'variables',
      '--allow-failures',
      '-i',
      'esv-a',
      '-E',
      'ESV_A=one',
    ],
    files: variableFile('esv-a', fileOf('esv-a', { expressionType: 7 })),
    world: [],
  },
  {
    id: 'variables push: a folder whose only file ends with .JSON is pushed',
    args: ['push', 'variables', '-E', 'ESV_A=one'],
    files: { 'esvs/variables/ESV-A.JSON': json(fileOf('esv-a')) },
    world: [],
  },
  {
    // changed in the move: the later of two files with one id fails (the old code kept the later one without a word)
    id: 'variables push: of two files with one id the later one fails and the earlier one is pushed',
    args: ['push', 'variables', '-E', 'ESV_A=one'],
    files: {
      ...variableFile('p1', fileOf('esv-a', { description: 'first' })),
      ...variableFile('p2', fileOf('esv-a', { description: 'second' })),
    },
    world: [],
  },
  {
    // changed in the move: a link that leads out of the tree is not followed (the old code pushed what it pointed to)
    id: 'variables push: a file that is a link out of the tree is refused, and the others are pushed',
    args: ['push', 'variables', '-E', 'ESV_A=one', '-E', 'ESV_OUT=two'],
    files: variableFile('esv-a', fileOf('esv-a')),
    links: { 'esvs/variables/esv-out.json': 'outside.json' },
    outside: { 'outside.json': json(fileOf('esv-out')) },
    world: [],
  },
  {
    // changed in the move: the library passes over a folder, whatever its name (the old code reported it as a file that it
    // could not read), and the list of the variables is not read after the push
    id: 'variables push: a folder with the name of a variable file is passed over, and the others are pushed',
    args: ['push', 'variables', '-E', 'ESV_A=one'],
    files: variableFile('esv-a', fileOf('esv-a')),
    dirs: ['esvs/variables/esv-b.json'],
    world: [],
  },
  {
    // changed in the move: with nothing else in the folder this pushes nothing and succeeds (the old code failed)
    id: 'variables push: a folder whose only entry ending with .json is a folder pushes nothing',
    args: ['push', 'variables'],
    dirs: ['esvs/variables/esv-b.json'],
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
    // changed in the move: the read of the variable list, that only the lines unchanged and pending restart use, goes (the push prints a count)
    id: 'variables push: a placeholder without a value fails that file and the others are pushed',
    args: ['push', 'variables', '-E', 'ESV_B_FLAG=from-flag'],
    files: {
      ...variableFile('esv-a-missing', fileOf('esv-a-missing')),
      ...variableFile('esv-b-flag', fileOf('esv-b-flag')),
    },
    world: [],
  },
  {
    // changed in the move: the variables are pushed in the order of their ids, esv-a before esv-a-2 (the old code: the order of the file names)
    id: 'variables push: the variables are pushed in the order of their ids',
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
    id: 'variables push: no folder esvs/variables fails whatever --allow-failures says',
    args: ['push', 'variables', '--allow-failures'],
    world: [],
  },
  {
    id: 'variables push: a folder without variable files fails whatever --allow-failures says',
    args: ['push', 'variables', '--allow-failures'],
    dirs: ['esvs/variables'],
    world: [],
  },
  {
    // changed in the move: the list of the variables is not read after the push
    id: 'variables push: --allow-failures keeps the command successful when a file cannot be read',
    args: ['push', 'variables', '--allow-failures', '-E', 'ESV_B=two'],
    files: {
      'esvs/variables/esv-a.json': '{ not json',
      ...variableFile('esv-b', fileOf('esv-b')),
    },
    world: [],
  },
  {
    // changed in the move: the read of the variable list, that only the lines unchanged and pending restart use, goes (the push prints a count)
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
    // changed in the move: the read of the variable list, that only the lines unchanged and pending restart use, goes (the push prints a count)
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
    // changed in the move: the guard of the placeholders of ESVs reads the ESVs of the tenant first and refuses a variable that names one that the tenant does not hold, unless --allow-unresolved-esv is given
    id: 'variables push: a description that names an ESV that the tenant does not hold is refused',
    args: ['push', 'variables', '-E', 'ESV_ZION_URL=a'],
    files: variableFile(
      'esv-zion-url',
      fileOf('esv-zion-url', { description: 'uses &{esv.notthere}' })
    ),
    world: [],
    fake: { secrets: [] },
  },
  {
    // changed in the move: the option is new, with the guard that it lifts
    id: 'variables push: --allow-unresolved-esv writes a description that names an ESV that the tenant does not hold',
    args: [
      'push',
      'variables',
      '--allow-unresolved-esv',
      '-E',
      'ESV_ZION_URL=a',
    ],
    files: variableFile(
      'esv-zion-url',
      fileOf('esv-zion-url', { description: 'uses &{esv.notthere}' })
    ),
    world: [],
    fake: { secrets: [] },
  },
  {
    id: 'variables push: a description may name a variable that is new in the same files',
    args: ['push', 'variables', '-E', 'ESV_A=one', '-E', 'ESV_B=two'],
    files: {
      ...variableFile(
        'esv-a',
        fileOf('esv-a', { description: 'see &{esv.b}' })
      ),
      ...variableFile('esv-b', fileOf('esv-b')),
    },
    world: [],
    fake: { secrets: [] },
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
    // changed in the move: the library fills a placeholder inside a string as the text of that string, so the value arrives as it is (the old code broke the file)
    id: 'variables push: a value with a double quote is pushed as it is',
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
    // changed in the move: a file without an id is refused (the old code pushed it to a variable named undefined)
    id: 'variables push: a file without an id is refused',
    args: ['push', 'variables', '-E', 'ESV_A=a'],
    files: variableFile('esv-a', {
      description: 'no id',
      expressionType: 'string',
      valueBase64: '${ESV_A}',
    }),
    world: [],
  },
  {
    // changed in the move: the old code dropped the variable without a message and succeeded; the library takes the id for an ordinary text and sends it
    id: 'variables push: a file whose id is __proto__ is pushed like any other id',
    args: ['push', 'variables'],
    files: variableFile(
      'esv-a',
      fileOf('esv-a', { _id: '__proto__', valueBase64: 'x' })
    ),
    world: [],
  },
  {
    // changed in the move: an id that is not one name of a request path is refused before any request (the old code let the request refuse a dot segment, a fragment and a control character, and sent a slash and a query)
    id: 'variables push: an id that is not one name is refused before any request, and the name constructor is sent',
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
    // changed in the move: a folder that is a link out of the tree is not followed (the old code pushed what it held)
    id: 'variables push: the folder esvs/variables as a link out of the tree fails the command',
    args: ['push', 'variables', '-E', 'ESV_A=one'],
    outside: { 'vars/esv-a.json': json(fileOf('esv-a')) },
    links: { 'esvs/variables': 'vars' },
    world: [],
  },
  {
    // changed in the move: the library selects by the id that a file holds, so the upper case file of the pair is the one
    id: 'variables push: -i with the upper case id of a pair pushes that one',
    args: ['push', 'variables', '-i', 'ESV-A', '-E', 'ESV_A=one'],
    files: {
      ...variableFile('first', fileOf('ESV-A', { description: 'upper' })),
      ...variableFile('second', fileOf('esv-a', { description: 'lower' })),
    },
    world: [],
  },
  {
    id: 'variables push: -i with an upper case file that cannot be used says that nothing was pushed',
    args: ['push', 'variables', '-i', 'ESV-A'],
    files: variableFile('ESV-A', fileOf('ESV-A')),
    world: [],
  },
  // an `_id` can be made of a value of the environment: it is filled, and the filled id is checked
  {
    id: 'variables push: a placeholder inside an _id is filled and the filled id is pushed',
    args: ['push', 'variables', '-E', 'ENV=dev', '-E', 'V=one'],
    files: variableFile(
      'esv-env-url',
      fileOf('x', { _id: 'esv-${ENV}-url', valueBase64: '${V}' })
    ),
    world: [],
  },
  {
    id: 'variables push: a value that holds a placeholder is filled once in a file whose _id is a placeholder',
    args: [
      'push',
      'variables',
      '-E',
      'ENV=dev',
      '-E',
      'V=keep ${ENV} as it is',
    ],
    files: variableFile(
      'esv-env-url',
      fileOf('x', { _id: 'esv-${ENV}-url', valueBase64: '${V}' })
    ),
    world: [],
  },
  {
    id: 'variables push: an _id that is a placeholder is filled and pushed',
    args: ['push', 'variables', '-E', 'WHO=esv-b', '-E', 'V=one'],
    files: variableFile(
      'who',
      fileOf('x', { _id: '${WHO}', valueBase64: '${V}' })
    ),
    world: [],
  },
  {
    // changed in the move: the library selects by the filled id (the old code took the name of the file)
    id: 'variables push: -i takes the filled id of an _id made by a placeholder',
    args: [
      'push',
      'variables',
      '-i',
      'esv-dev-url',
      '-E',
      'ENV=dev',
      '-E',
      'V=one',
    ],
    files: variableFile(
      'esv-env-url',
      fileOf('x', { _id: 'esv-${ENV}-url', valueBase64: '${V}' })
    ),
    world: [],
  },
  {
    // changed in the move: the read of the variable list, that only the lines unchanged and pending restart use, goes (the push prints a count)
    id: 'variables push: an _id whose placeholder has no value fails that file and the others are pushed',
    args: ['push', 'variables', '-E', 'V=one', '-E', 'ESV_A=two'],
    files: {
      ...variableFile('esv-a', fileOf('esv-a')),
      ...variableFile(
        'esv-env-url',
        fileOf('x', { _id: 'esv-${ENV}-url', valueBase64: '${V}' })
      ),
    },
    world: [],
  },
  {
    // changed in the move: the filled id is checked (the old code sent it)
    id: 'variables push: a value that makes an _id a path or a placeholder is refused and nothing is sent for it',
    args: [
      'push',
      'variables',
      '-E',
      'ENV=a/b',
      '-E',
      'OTHER=${ENV}',
      '-E',
      'V=one',
    ],
    files: {
      ...variableFile(
        'p1',
        fileOf('x', { _id: 'esv-${ENV}', valueBase64: '${V}' })
      ),
      ...variableFile(
        'p2',
        fileOf('x', { _id: 'esv-${OTHER}', valueBase64: '${V}' })
      ),
    },
    world: [],
  },
  {
    // changed in the move: the later of two files with one filled id fails (the old code kept the later one without a word)
    id: 'variables push: an _id that fills to the id of another file fails the later one',
    args: [
      'push',
      'variables',
      '-E',
      'ENV=a',
      '-E',
      'ESV_A=one',
      '-E',
      'V=two',
    ],
    files: {
      ...variableFile('p1', fileOf('esv-a')),
      ...variableFile(
        'p2',
        fileOf('x', { _id: 'esv-${ENV}', valueBase64: '${V}' })
      ),
    },
    world: [],
  },
  {
    // a file that holds a placeholder for a whole value is written by hand, so it is not made with `json()`
    id: 'variables push: a value without quotes that is one JSON value is taken for that value',
    args: [
      'push',
      'variables',
      '-E',
      'DESC="a text of the environment"',
      '-E',
      'ESV_A="one"',
    ],
    files: {
      'esvs/variables/esv-a.json':
        '{\n  "_id": "esv-a",\n  "description": ${DESC},\n  "expressionType": "string",\n  "valueBase64": ${ESV_A}\n}\n',
    },
    world: [],
  },
  {
    // changed in the move: a value cannot add, remove or replace a member of its file, and a member is written once (the old
    // code put the text into the file and kept the later member without a word)
    id: 'variables push: a value that adds a member, a placeholder in a member name and a member written twice are refused',
    args: [
      'push',
      'variables',
      '-E',
      'REST="x", "_id": "esv-evil"',
      '-E',
      'NAME=description',
      '-E',
      'ESV_D=four',
    ],
    files: {
      'esvs/variables/p1.json': '{ "_id": "esv-a", "valueBase64": ${REST} }\n',
      'esvs/variables/p2.json':
        '{ "_id": "esv-b", "${NAME}": "x", "valueBase64": "x" }\n',
      'esvs/variables/p3.json':
        '{ "_id": "esv-c", "valueBase64": "x", "_id": "esv-evil" }\n',
      ...variableFile('esv-d', fileOf('esv-d')),
    },
    world: [],
    never: ['esv-evil', 'esv-a', 'esv-b', 'esv-c'],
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
