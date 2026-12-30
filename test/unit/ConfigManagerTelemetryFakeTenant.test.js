import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * `config pull telemetry` and `config push telemetry`, driven as the real CLI of this checkout against a fake tenant (the table
 * runner is `test/utils/ConfigTypeTable.js`; read its head for what a scenario may say and what the snapshot holds). A scenario is
 * one run of one command: its snapshot holds the exit code, the requests that reached the tenant in the order in which they
 * arrived (login left out), the bodies of the writes, the files that the run wrote, and what the command printed.
 *
 * The scenarios were first recorded on the code that existed before the library's file-set functions of this type were used. The
 * commit that moved the type onto the library re-recorded the rows that changed, so that the difference between the two snapshots
 * is the differential of the move. A comment `changes in the rewire` above a scenario names a row that the move changed, with
 * the reason (each is in MIGRATION.md); where it says `(the printed words only)`, the requests, the bodies, the files and the
 * exit code are the old ones. The requests, the bodies and the files of the other rows are the ones of the old code,
 * byte for byte; their printed text moved only where the library says a thing in its own words, and where the command no longer
 * reads the files itself (the line that counted the exporters that it had read is gone).
 *
 * The tenant is a Cloud tenant whose log exporters the fake holds as a store, by category (`telemetry`): the list answers the
 * object as it is, a `PUT` stores the exporter (a category that the object does not hold answers `404`), and `telemetryLimit`
 * makes the tenant refuse an exporter beyond that many with the `409` that a tenant answered when a second exporter was pushed to a
 * tenant that allows one. The tenant masks its secrets: the header values and the token of the default world are empty, as they were
 * recorded. All names and values are sample data.
 */

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** An exporter of the category `otlp` as the tenant holds it, with the members that matter here (the values of the headers are masked). */
const otlp = (id, extra = {}) => ({
  id,
  type: 'HTTP',
  endpoint: 'https://siem.zion.example.com:4317',
  headers: { 'api-key': '', 'api-secret': '' },
  ...extra,
});

/** An exporter of the category `splunk` as the tenant holds it, with the members that matter here (the token is masked). */
const splunk = (id, extra = {}) => ({
  id,
  endpoint: 'https://splunk.matrix.example.com:8088',
  index: 'main',
  token: '',
  ...extra,
});

/** The members that a tenant adds to every exporter and that no step of the command looks at. */
const FULL = {
  otlp: { encoding: 'JSON', sources: ['am-activity', 'idm-activity'] },
  splunk: { sources: ['am-access'] },
};

/** What the tenant holds by default: one exporter of each category, in the shape that was recorded. */
const defaultWorld = () => ({
  otlp: [otlp('zion-otlp', FULL.otlp)],
  splunk: [splunk('matrix-splunk', FULL.splunk)],
});

/** Ids that are not one name of a request path; `../x`, `a/b`, `..` and the empty id have a row of their own. */
const REFUSED_IDS = [
  '.',
  '../../x',
  'a\\b',
  '..\\..\\x',
  '/etc/x',
  'C:\\x',
  '..C:/x',
  'a\u0000b',
  'a\nb',
  'a\tb',
  'a ',
  ' a',
  'a;b',
  'a?b',
  'a#b',
  'a%b',
  '%2e%2e',
  `/${'*'.repeat(200)}${'n'.repeat(100)}`,
  '\ud800',
  '${x}',
];

/** Ids that are unusual and are file names; the last two are one name on a file system that ignores the Unicode form. */
const NAMES_THAT_ARE_FILE_NAMES = [
  'CON',
  'nul.txt',
  'a.',
  '..foo',
  '.hidden',
  '-x',
  'a b',
  'a:b',
  'n'.repeat(255),
  '\u00e9',
  'e\u0301',
];

/** Names of a category that are not `otlp` or `splunk`. */
const OTHER_CATEGORIES = [
  '../x',
  'a/b',
  'a\\b',
  '..',
  '.',
  '',
  'OTLP',
  'splunk ',
  'CON',
  '__proto__',
  'constructor',
  'toString',
  'a\u0000b',
];

/** The file of an exporter in the tree of a push: `telemetry/<category>/<name>.json`. */
const exporterFile = (category, name, file) => ({
  [`telemetry/${category}/${name}.json`]: json(file),
});

/** The file that a pull writes for `otlp('zion-otlp')`: the headers hold placeholders. */
const otlpFile = (id, extra = {}) => ({
  ...otlp(id),
  headers: {
    'api-key': `\${TELEMETRY_HEADER_OTLP_${id.toUpperCase().replace(/-/g, '_')}_API_KEY}`,
    'api-secret': `\${TELEMETRY_HEADER_OTLP_${id.toUpperCase().replace(/-/g, '_')}_API_SECRET}`,
  },
  ...extra,
});

/** A tenant that holds no exporter. */
const NONE = { otlp: [], splunk: [] };

/** Two files of one category that hold one id; the copy sorts before the file that is named after the id. */
const TWO_FILES_OF_ONE_ID = {
  ...exporterFile(
    'otlp',
    'zion-a',
    otlp('zion-a', { endpoint: 'https://named.zion.example.com' })
  ),
  ...exporterFile(
    'otlp',
    'copy-of-zion-a',
    otlp('zion-a', { endpoint: 'https://copy.zion.example.com' })
  ),
};

const SCENARIOS = [];
const add = (...scenarios) => SCENARIOS.push(...scenarios);

// ---------------------------------------------------------------------------------------------------------------------------
// pull: telemetry/<category>/<id>.json
// ---------------------------------------------------------------------------------------------------------------------------
add(
  {
    id: 'telemetry pull: an exporter of each category is written and one request is sent',
    args: ['pull', 'telemetry'],
  },
  {
    id: 'telemetry pull: -c writes the exporters of one category',
    args: ['pull', 'telemetry', '-c', 'splunk'],
  },
  {
    id: 'telemetry pull: -i without a category writes the exporter of that id',
    args: ['pull', 'telemetry', '-i', 'zion-otlp'],
  },
  {
    id: 'telemetry pull: -i with the other category fails and writes nothing',
    args: ['pull', 'telemetry', '-c', 'splunk', '-i', 'zion-otlp'],
  },
  {
    id: 'telemetry pull: -i that no exporter has fails without a category',
    args: ['pull', 'telemetry', '-i', 'nobody'],
  },
  {
    id: 'telemetry pull: -i that no exporter has fails although --allow-failures is given',
    args: ['pull', 'telemetry', '-i', 'nobody', '--allow-failures'],
  },
  {
    // changes in the rewire: the exporter is a finding, and not an exporter that is not there; the one that is named is not forgiven
    id: 'telemetry pull: -i of an exporter that cannot be written fails although --allow-failures is given',
    exit: 1,
    args: ['pull', 'telemetry', '-i', 'matrix-splunk', '--allow-failures'],
    world: {
      otlp: [],
      // a number: no variable can stand for a secret that is one, so no file is written
      splunk: [splunk('matrix-splunk', { token: 424242 })],
    },
  },
  {
    // changes in the rewire: the exporter is a finding of its own, not an exporter that is not there
    id: 'telemetry pull: -c and -i of an exporter that cannot be written name its reason and fail although --allow-failures is given',
    exit: 1,
    args: [
      'pull',
      'telemetry',
      '-c',
      'splunk',
      '-i',
      'matrix-splunk',
      '--allow-failures',
    ],
    world: {
      otlp: [],
      splunk: [splunk('matrix-splunk', { token: 424242 })],
    },
  },
  {
    // changes in the rewire: the folder of the category is made although it has no file
    id: 'telemetry pull: -c of a category without an exporter is a success',
    args: ['pull', 'telemetry', '-c', 'splunk'],
    world: { otlp: [otlp('zion-otlp')], splunk: [] },
  },
  {
    // changes in the rewire: the library refuses a category that is not otlp or splunk before it reads (before: nothing was found and the command succeeded)
    id: 'telemetry pull: -c that is no category is refused before any request',
    args: ['pull', 'telemetry', '-c', 'zfoo'],
  },
  {
    id: 'telemetry pull: a file that the pull does not write stays where it is',
    args: ['pull', 'telemetry'],
    files: exporterFile('otlp', 'zion-gone', otlp('zion-gone')),
  },
  {
    // changes in the rewire: the folder of each category that the answer holds a list for is made, also when it gets no file
    id: 'telemetry pull: a tenant without exporters is a success that writes no file',
    args: ['pull', 'telemetry'],
    world: { otlp: [], splunk: [] },
  },
  {
    // changes in the rewire: only the empty folder of the category splunk, which is made although it gets no file
    id: 'telemetry pull: the placeholder of a header is the category, the id and the name in capitals with dashes turned into underscores',
    args: ['pull', 'telemetry'],
    world: {
      otlp: [
        otlp('zion-otlp', {
          headers: {
            'Api-Key': '',
            x_trace: '',
            'a.b': '',
            'with space': '',
          },
        }),
      ],
      splunk: [],
    },
  },
  {
    // changes in the rewire: the exporter with a header named __proto__ is a finding and gets no file (the first reason of an exporter is the one that is named); the exporter whose headers are null is written as before
    id: 'telemetry pull: headers named __proto__, with a placeholder, that share one placeholder name, or that are null',
    args: ['pull', 'telemetry'],
    world: {
      otlp: [
        otlp('zion-otlp', {
          headers: JSON.parse(
            '{"__proto__": "", "a-b": "", "a_b": "", "x${y}": ""}'
          ),
        }),
        otlp('zion-null', { headers: null }),
      ],
      splunk: [],
    },
  },
  {
    // a clear token or basicAuth password becomes a variable (the pull refused the exporter before frodo-lib 5.0.0-97); the header values already become placeholders
    id: 'telemetry pull: an exporter with a secret in the clear gets a variable in its place',
    args: ['pull', 'telemetry'],
    world: {
      otlp: [
        otlp('zion-otlp', {
          headers: { 'api-key': 'sample-header-value' },
          basicAuth: { username: 'zion', password: 'sample-password' },
        }),
      ],
      splunk: [splunk('matrix-splunk', { token: 'sample-token-value' })],
    },
  },
  {
    id: 'telemetry pull: a list that cannot be read fails and writes nothing',
    args: ['pull', 'telemetry'],
    fake: { failRequests: [{ method: 'GET', path: '/environment/telemetry' }] },
  },
  {
    // changes in the rewire (the printed words only): the answer is refused in the words of the library
    id: 'telemetry pull: an answer that is null fails',
    args: ['pull', 'telemetry'],
    fake: {
      answerRequests: [
        { method: 'GET', path: '/environment/telemetry', body: null },
      ],
    },
  },
  {
    id: 'telemetry pull: an answer that holds no category is a success that writes nothing',
    args: ['pull', 'telemetry'],
    fake: {
      answerRequests: [
        { method: 'GET', path: '/environment/telemetry', body: {} },
      ],
    },
  },
  {
    // changes in the rewire: a category that is not otlp or splunk is a notice, the other exporters are still written
    id: 'telemetry pull: a category that the tenant adds is a notice',
    args: ['pull', 'telemetry'],
    world: { otlp: [otlp('zion-otlp')], splunk: [], zeta: [{ id: 'one' }] },
  },
  {
    // changes in the rewire: a category that is not otlp or splunk is a notice and gets no folder; before, the whole pull failed
    id: 'telemetry pull: categories with other names are notices, and nothing is written for them',
    args: ['pull', 'telemetry'],
    world: {
      otlp: [otlp('zion-otlp')],
      splunk: [],
      ...Object.fromEntries(
        OTHER_CATEGORIES.map((category) => [category, [otlp('zion-x')]])
      ),
    },
  },
  {
    // changes in the rewire: an id that is not one name of a request path is a finding; before, each was written under a name made of it
    id: 'telemetry pull: the other spellings of an id that is not one name of a request path get no file',
    args: ['pull', 'telemetry'],
    world: {
      otlp: [...REFUSED_IDS, 'zion-ok'].map((id) => otlp(id)),
      splunk: [],
    },
  },
  {
    // changes in the rewire: of two Unicode forms of one name the first in the order of the ids is written (before: the first of the answer)
    id: 'telemetry pull: ids that are file names are written as they are, and two Unicode forms of one name are a pair',
    args: ['pull', 'telemetry'],
    world: {
      otlp: NAMES_THAT_ARE_FILE_NAMES.map((id) => otlp(id)),
      splunk: [],
    },
  },
  {
    // changes in the rewire: a file that is a link is replaced; before, the pull wrote through it and overwrote the file at its end
    id: 'telemetry pull: the file of an exporter that is a link out of the tree is replaced, not written through',
    args: ['pull', 'telemetry'],
    outside: { 'outside.json': json({ untouched: true }) },
    links: { 'telemetry/otlp/zion-otlp.json': 'outside.json' },
  },
  {
    // changes in the rewire: a folder that is a link out of the tree fails its exporters; before, the pull wrote into it
    id: 'telemetry pull: the folder of a category that is a link out of the tree fails its exporter',
    args: ['pull', 'telemetry'],
    outside: { 'out/keep.json': json({ untouched: true }) },
    links: { 'telemetry/otlp': 'out' },
  },
  {
    id: 'telemetry pull: a list that cannot be read fails although --allow-failures is given',
    args: ['pull', 'telemetry', '--allow-failures'],
    fake: { failRequests: [{ method: 'GET', path: '/environment/telemetry' }] },
  },
  {
    id: 'telemetry pull: a folder that cannot be written fails every exporter',
    args: ['pull', 'telemetry'],
    dirs: ['telemetry'],
    chmod: { telemetry: 0o555 },
  },
  {
    // changes in the rewire: an id that is not a name of its own is a finding of the pull (long names follow the checksum rule)
    id: 'telemetry pull: ids that hold a path or leave no name',
    args: ['pull', 'telemetry'],
    world: {
      otlp: [otlp('../x'), otlp('a/b'), otlp('..'), otlp(''), otlp('zion-ok')],
      splunk: [],
    },
  },
  {
    // changes in the rewire: of two ids that make one file name, the first in the order of the ids is written (before: the first of the answer)
    id: 'telemetry pull: a long id is shortened, ids that differ in case are a pair',
    args: ['pull', 'telemetry'],
    world: {
      otlp: [otlp('n'.repeat(300)), otlp('zion-a'), otlp('ZION-A')],
      splunk: [],
    },
  },
  {
    // changes in the rewire: an exporter without an id is a finding (today its file is named after the word undefined)
    id: 'telemetry pull: an exporter without an id',
    args: ['pull', 'telemetry'],
    world: { otlp: [otlp(undefined), otlp('zion-ok')], splunk: [] },
  },
  {
    id: 'telemetry pull: a tenant that is not a Cloud tenant is refused before any request',
    args: ['pull', 'telemetry'],
    deploy: 'forgeops',
    world: NONE,
  },
  {
    id: 'telemetry pull: a login that fails fails the command before any request',
    args: ['pull', 'telemetry'],
    world: NONE,
    fake: { failRequests: [{ method: 'POST', path: '/oauth2/access_token' }] },
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// push: telemetry/<category>/<name>.json
// ---------------------------------------------------------------------------------------------------------------------------
const KEY = 'TELEMETRY_HEADER_OTLP_ZION_OTLP_API_KEY';
const SECRET = 'TELEMETRY_HEADER_OTLP_ZION_OTLP_API_SECRET';

/** An exporter whose endpoint names an ESV, and a tenant that holds no variable and no secret. */
const otlpWithEsv = (name = 'siem-host') =>
  otlp('zion-otlp', { endpoint: `https://&{esv.${name}}:4317` });
const NO_ESVS = { variableStore: [], secrets: [] };
add(
  {
    id: 'telemetry push: an exporter is put to its category and id, with the values of its placeholders',
    args: ['push', 'telemetry', '-E', `${KEY}=key-one`, '-E', `${SECRET}=two`],
    files: exporterFile('otlp', 'zion-otlp', otlpFile('zion-otlp', FULL.otlp)),
    world: NONE,
  },
  {
    id: 'telemetry push: a placeholder anywhere in the file is filled, and the values come from -E, --env-file and the process in that order (a name that only the process holds is filled from it)',
    args: [
      'push',
      'telemetry',
      '--env-file',
      'values.env',
      '-E',
      `${KEY}=from-flag`,
    ],
    files: {
      ...exporterFile(
        'otlp',
        'zion-otlp',
        otlpFile('zion-otlp', { endpoint: 'https://${ZION_HOST}:4317' })
      ),
      'values.env': `${KEY}=from-file\n${SECRET}=from-file\n`,
    },
    env: { [SECRET]: 'from-process', ZION_HOST: 'from-process' },
    world: NONE,
  },
  {
    id: 'telemetry push: an exporter of the category splunk is put as it is in the file',
    args: ['push', 'telemetry'],
    files: exporterFile(
      'splunk',
      'matrix-splunk',
      splunk('matrix-splunk', FULL.splunk)
    ),
    world: NONE,
  },
  {
    id: 'telemetry push: -c pushes the exporters of one category',
    args: ['push', 'telemetry', '-c', 'splunk'],
    files: {
      ...exporterFile('splunk', 'matrix-splunk', splunk('matrix-splunk')),
      ...exporterFile('otlp', 'zion-otlp', otlpFile('zion-otlp')),
    },
    world: NONE,
  },
  {
    // changes in the rewire (the printed words only): -i matches the id that the file holds and no longer the name of the file; this file is named after its id, so the request stays
    id: 'telemetry push: -c and -i push the one exporter that has the id',
    args: ['push', 'telemetry', '-c', 'otlp', '-i', 'zion-otlp'],
    files: {
      ...exporterFile('otlp', 'zion-otlp', otlp('zion-otlp')),
      ...exporterFile('otlp', 'zion-other', otlp('zion-other')),
    },
    world: NONE,
  },
  {
    // changes in the rewire: -i matches the id (before: the file telemetry/otlp/zion-the-id.json, whose id is another one, was pushed)
    id: 'telemetry push: -i pushes the exporter of that id, whatever the name of its file is',
    args: ['push', 'telemetry', '-c', 'otlp', '-i', 'zion-the-id'],
    files: {
      ...exporterFile('otlp', 'some-other-name', otlp('zion-the-id')),
      ...exporterFile('otlp', 'zion-the-id', otlp('zion-decoy')),
    },
    world: NONE,
  },
  {
    // changes in the rewire: the name of a file is no longer what -i names
    id: 'telemetry push: -i that is only the name of a file fails although --allow-failures is given',
    args: [
      'push',
      'telemetry',
      '-c',
      'otlp',
      '-i',
      'some-other-name',
      '--allow-failures',
    ],
    files: exporterFile('otlp', 'some-other-name', otlp('zion-the-id')),
    world: NONE,
  },
  {
    // changes in the rewire (the printed words only): every file is read, so a file of another exporter that cannot be used is a warning
    id: 'telemetry push: -i leaves a file of another exporter that cannot be used alone with a warning',
    args: ['push', 'telemetry', '-c', 'otlp', '-i', 'zion-otlp'],
    files: {
      ...exporterFile('otlp', 'zion-otlp', otlp('zion-otlp')),
      'telemetry/otlp/zion-broken.json': '{ not json',
    },
    world: NONE,
  },
  {
    // changes in the rewire (the printed words only): every file is read, so a file that cannot be used may be the one that holds the id: its error is the failure
    id: 'telemetry push: -i that no usable file holds fails with the error of the file that cannot be used',
    args: ['push', 'telemetry', '-c', 'otlp', '-i', 'nobody'],
    files: {
      ...exporterFile('otlp', 'zion-otlp', otlp('zion-otlp')),
      'telemetry/otlp/zion-broken.json': '{ not json',
    },
    world: NONE,
  },
  {
    // changes in the rewire (the printed words only): a telemetry that is a file is refused with the words of the reader
    id: 'telemetry push: a telemetry that is a file fails although --allow-failures is given',
    args: ['push', 'telemetry', '--allow-failures'],
    files: { telemetry: 'not a folder' },
    world: NONE,
  },
  {
    id: 'telemetry push: names every exporter when none of the files can be read',
    args: ['push', 'telemetry'],
    files: {
      'telemetry/otlp/zion-a.json': '{ not json',
      'telemetry/splunk/matrix-b.json': '{ not json',
    },
    world: NONE,
  },
  {
    // changes in the rewire: the first file by name is sent and the other fails; before, -i sent the file named after the id
    id: 'telemetry push: -i of an id that two files hold sends the first file by name and fails the other',
    args: ['push', 'telemetry', '-c', 'otlp', '-i', 'zion-a'],
    files: TWO_FILES_OF_ONE_ID,
    world: NONE,
  },
  {
    // changes in the rewire: the first file by name is sent and the other fails; before, both were sent and the command succeeded
    id: 'telemetry push: two files with one id send the first by name and fail the other',
    args: ['push', 'telemetry'],
    files: TWO_FILES_OF_ONE_ID,
    world: NONE,
  },
  {
    // changes in the rewire: a file that is a link out of the tree fails; before, it was read and sent
    id: 'telemetry push: a file that is a link out of the tree fails and the others are sent',
    args: ['push', 'telemetry'],
    files: exporterFile('otlp', 'zion-otlp', otlp('zion-otlp')),
    outside: { 'outside.json': json(otlp('zion-outside')) },
    links: { 'telemetry/otlp/zion-outside.json': 'outside.json' },
    world: NONE,
  },
  {
    // changes in the rewire: a folder telemetry that is a link out of the tree fails; before, its files were read and sent
    id: 'telemetry push: a folder telemetry that is a link out of the tree fails',
    args: ['push', 'telemetry'],
    outside: { 'out/otlp/zion-out.json': json(otlp('zion-out')) },
    links: { telemetry: 'out' },
    world: NONE,
  },
  {
    id: 'telemetry push: the folder of a category that is a link out of the tree is left out',
    args: ['push', 'telemetry'],
    files: exporterFile('splunk', 'matrix-splunk', splunk('matrix-splunk')),
    outside: { 'out/zion-out.json': json(otlp('zion-out')) },
    links: { 'telemetry/otlp': 'out' },
    world: NONE,
  },
  {
    id: 'telemetry push: -i without a category is refused before any request',
    args: ['push', 'telemetry', '-i', 'zion-otlp'],
    files: exporterFile('otlp', 'zion-otlp', otlp('zion-otlp')),
    world: NONE,
    // the usage text that follows the message is not pinned here: the -h snapshots hold it
    focus: { words: 'requires category' },
  },
  {
    id: 'telemetry push: -i that no exporter has fails and sends nothing',
    args: ['push', 'telemetry', '-c', 'otlp', '-i', 'nobody'],
    files: exporterFile('otlp', 'zion-otlp', otlp('zion-otlp')),
    world: NONE,
  },
  {
    id: 'telemetry push: -i of a category that has no folder fails and sends nothing',
    args: ['push', 'telemetry', '-c', 'splunk', '-i', 'zion-otlp'],
    files: exporterFile('otlp', 'zion-otlp', otlp('zion-otlp')),
    world: NONE,
  },
  {
    id: 'telemetry push: -i that is a path matches no exporter, and no file above the folder is read',
    args: ['push', 'telemetry', '-c', 'otlp', '-i', '../x'],
    files: {
      ...exporterFile('otlp', 'zion-otlp', otlp('zion-otlp')),
      'telemetry/x.json': json(otlp('x')),
    },
    world: NONE,
  },
  {
    // changes in the rewire: a category that is not otlp or splunk is refused before a file is listed or read (before: nothing was found and the command succeeded)
    id: 'telemetry push: -c that is a path names no folder, and no folder beside telemetry is read',
    args: ['push', 'telemetry', '-c', '../x'],
    files: {
      ...exporterFile('otlp', 'zion-otlp', otlp('zion-otlp')),
      'x/zion-decoy.json': json(otlp('zion-decoy')),
    },
    world: NONE,
  },
  {
    id: 'telemetry push: a category that has no folder is a success that sends nothing',
    args: ['push', 'telemetry', '-c', 'splunk'],
    files: exporterFile('otlp', 'zion-otlp', otlp('zion-otlp')),
    world: NONE,
  },
  {
    id: 'telemetry push: no folder telemetry fails',
    args: ['push', 'telemetry'],
    world: NONE,
  },
  {
    id: 'telemetry push: a folder without exporters is a success that sends nothing',
    args: ['push', 'telemetry'],
    dirs: ['telemetry'],
    files: { 'telemetry/readme.txt': 'not an exporter' },
    world: NONE,
  },
  {
    id: 'telemetry push: a second exporter is refused by a tenant that allows one, the first is pushed and the command fails',
    args: ['push', 'telemetry', '-E', `${KEY}=a`, '-E', `${SECRET}=b`],
    files: {
      ...exporterFile('otlp', 'zion-otlp', otlpFile('zion-otlp')),
      ...exporterFile('splunk', 'matrix-splunk', splunk('matrix-splunk')),
    },
    world: NONE,
    fake: { telemetryLimit: 1 },
  },
  {
    id: 'telemetry push: --allow-failures names the exporter that was refused and succeeds',
    args: [
      'push',
      'telemetry',
      '--allow-failures',
      '-E',
      `${KEY}=a`,
      '-E',
      `${SECRET}=b`,
    ],
    files: {
      ...exporterFile('otlp', 'zion-otlp', otlpFile('zion-otlp')),
      ...exporterFile('splunk', 'matrix-splunk', splunk('matrix-splunk')),
    },
    world: NONE,
    fake: { telemetryLimit: 1 },
  },
  {
    id: 'telemetry push: a PUT that fails does not stop the others',
    args: ['push', 'telemetry'],
    files: {
      ...exporterFile('otlp', 'zion-a', otlp('zion-a')),
      ...exporterFile('otlp', 'zion-b', otlp('zion-b')),
    },
    world: NONE,
    fake: {
      failRequests: [
        { method: 'PUT', path: '/environment/telemetry/otlp/zion-a' },
      ],
    },
  },
  {
    id: 'telemetry push: a placeholder without a value fails that file and the others are pushed',
    args: ['push', 'telemetry', '-E', `${KEY}=a`, '-E', `${SECRET}=b`],
    files: {
      ...exporterFile('otlp', 'zion-a', otlpFile('zion-a')),
      ...exporterFile('otlp', 'zion-otlp', otlpFile('zion-otlp')),
    },
    world: NONE,
  },
  {
    id: 'telemetry push: a file that is not JSON fails alone, the extension is read in any case',
    args: ['push', 'telemetry'],
    files: {
      'telemetry/otlp/zion-a.json': '{ not json',
      'telemetry/otlp/ZION-B.JSON': json(otlp('zion-b')),
      'telemetry/otlp/notes.txt': 'ignored',
    },
    world: NONE,
  },
  {
    // changed with frodo-lib 5.0.0-90: a value without quotes is filled and sent as one JSON value, as before the rewire (from
    // the rewire to that version such a file was refused)
    id: 'telemetry push: a file that is JSON only after its placeholders are filled is sent',
    args: ['push', 'telemetry', '-E', 'ZION_SOURCES=["am-access"]'],
    files: {
      'telemetry/otlp/zion-a.json':
        '{ "id": "zion-a", "sources": ${ZION_SOURCES} }',
    },
    world: NONE,
  },
  {
    // changes in the rewire: a quote and a backslash in a value arrive as they are (before: the value was put into the text of the file)
    id: 'telemetry push: a value with a quote and a backslash is put into its string as it is',
    args: ['push', 'telemetry', '-E', `ZION_KEY=a"b\\c`],
    files: exporterFile(
      'otlp',
      'zion-otlp',
      otlp('zion-otlp', { headers: { 'api-key': '${ZION_KEY}' } })
    ),
    world: NONE,
  },
  {
    id: 'telemetry push: the exporters are pushed by category and then by the name of the file',
    args: ['push', 'telemetry'],
    files: {
      ...exporterFile('splunk', 'a-splunk', splunk('a-splunk')),
      ...exporterFile('otlp', 'zion-b', otlp('zion-b')),
      ...exporterFile('otlp', 'zion-a', otlp('zion-a')),
    },
    world: NONE,
  },
  {
    id: 'telemetry push: the id is the one in the file, never the name of the file',
    args: ['push', 'telemetry'],
    files: exporterFile('otlp', 'some-other-name', otlp('zion-the-id')),
    world: NONE,
  },
  {
    // changes in the rewire: a file without an id is refused (before: it was put to an exporter named undefined)
    id: 'telemetry push: a file without an id is refused',
    args: ['push', 'telemetry'],
    files: exporterFile('otlp', 'zion-otlp', { ...otlp('x'), id: undefined }),
    world: NONE,
  },
  {
    // changes in the rewire: a folder that is not otlp or splunk is refused (before: the tenant answered for it)
    id: 'telemetry push: a folder that is no category is refused before any request for it',
    args: ['push', 'telemetry'],
    // the folder OTLP and the folder otlp are one folder on a file system that ignores case: only one of them is made
    files: {
      ...exporterFile('zfoo', 'zion-a', otlp('zion-a')),
      ...exporterFile('__proto__', 'zion-b', otlp('zion-b')),
      ...exporterFile('OTLP', 'zion-c', otlp('zion-c')),
      ...exporterFile('splunk', 'matrix-splunk', splunk('matrix-splunk')),
    },
    world: NONE,
  },
  {
    // changes in the rewire: an id that is not a request-safe name is refused before any request (before: a dot segment and a fragment were refused by the request layer, a slash and a query were sent)
    id: 'telemetry push: an id that is not one name of a request path is refused before any request',
    args: ['push', 'telemetry'],
    files: {
      ...exporterFile('otlp', 'p1', otlp('../x')),
      ...exporterFile('otlp', 'p2', otlp('a/b')),
      ...exporterFile('otlp', 'p3', otlp('x?y=1')),
      ...exporterFile('otlp', 'p4', otlp('x#y')),
    },
    world: NONE,
  },
  {
    // changes in the rewire: the guard of the placeholders of ESVs reads the variables and the secrets of the tenant first and refuses a file that names an ESV that the tenant does not hold, unless --allow-unresolved-esv is given
    id: 'telemetry push: a file that names an ESV that the tenant does not hold is refused',
    args: ['push', 'telemetry'],
    files: exporterFile('otlp', 'zion-otlp', otlpWithEsv()),
    world: NONE,
    fake: NO_ESVS,
  },
  {
    // changes in the rewire: --allow-unresolved-esv is new on this command
    id: 'telemetry push: --allow-unresolved-esv writes a file that names an ESV that the tenant does not hold',
    args: ['push', 'telemetry', '--allow-unresolved-esv'],
    files: exporterFile('otlp', 'zion-otlp', otlpWithEsv()),
    world: NONE,
    fake: NO_ESVS,
  },
  {
    // changes in the rewire: the variables of the tenant are read first, and an ESV that the tenant holds is accepted
    id: 'telemetry push: a file that names an ESV that the tenant holds is put',
    args: ['push', 'telemetry'],
    files: exporterFile('otlp', 'zion-otlp', otlpWithEsv('siem.host')),
    world: NONE,
    fake: {
      variableStore: [{ _id: 'esv-siem-host', expressionType: 'string' }],
      secrets: [],
    },
  },
  {
    // a push sends what the file holds: only the pull replaces a clear token or basicAuth password
    id: 'telemetry push: a secret in the clear is put as it is',
    args: ['push', 'telemetry'],
    files: {
      ...exporterFile(
        'otlp',
        'zion-otlp',
        otlp('zion-otlp', {
          headers: { 'api-key': 'sample-header-value' },
          basicAuth: { username: 'zion', password: 'sample-password' },
        })
      ),
      ...exporterFile(
        'splunk',
        'matrix-splunk',
        splunk('matrix-splunk', { token: 'sample-token-value' })
      ),
    },
    world: NONE,
  },
  {
    id: 'telemetry push: a tenant that is not a Cloud tenant is refused before any request',
    args: ['push', 'telemetry'],
    deploy: 'forgeops',
    world: NONE,
  },
  {
    id: 'telemetry push: a login that fails fails the command before any request',
    args: ['push', 'telemetry'],
    world: NONE,
    fake: { failRequests: [{ method: 'POST', path: '/oauth2/access_token' }] },
  }
);

defineTypeTable(
  'config pull and push of the telemetry exporters against a fake tenant',
  SCENARIOS,
  (scenario) => ({ telemetry: scenario.world ?? defaultWorld() })
);
