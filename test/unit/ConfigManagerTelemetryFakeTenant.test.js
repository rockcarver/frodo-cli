import { defineTypeTable } from '../utils/ConfigTypeTable.js';

/**
 * `config pull telemetry` and `config push telemetry`, driven as the real CLI of this checkout against a fake tenant (the table
 * runner is `test/utils/ConfigTypeTable.js`; read its head for what a scenario may say and what the snapshot holds). A scenario is
 * one run of one command: its snapshot holds the exit code, the requests that reached the tenant in the order in which they
 * arrived (login left out), the bodies of the writes, the files that the run wrote, and what the command printed.
 *
 * The scenarios were recorded on the code that existed before the library's file-set functions of this type were used (the base
 * commit of the pull request that added this file). The pull request that moves the type onto the library re-records the rows that
 * change, and says in its message why each changes; the difference between the snapshot of that commit and the one before it is the
 * differential of the move. A comment `changes in the rewire` above a scenario names the rows that are expected to change, with the
 * reason. The requests, the bodies and the files of the other rows must stay as they are, byte for byte; their printed text moves
 * only where the library says a thing in its own words.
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
    // changes in the rewire: the folder telemetry is owned also when the pull writes no exporter
    id: 'telemetry pull: a tenant without exporters is a success that writes nothing',
    args: ['pull', 'telemetry'],
    world: { otlp: [], splunk: [] },
  },
  {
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
    // changes in the rewire: a header named __proto__ or with a placeholder in its name is a finding, two headers with one placeholder name are refused; an exporter whose headers are null may change too (the library reads the headers itself)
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
    // changes in the rewire: a non-empty clear token or basicAuth password is refused (the pull writes no file for that exporter); the header values already become placeholders
    id: 'telemetry pull: a secret that the tenant gives in the clear is written as it is, except the header values',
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
    // changes in the rewire: the answer is refused in the words of the library
    id: 'telemetry pull: an answer that is null fails',
    args: ['pull', 'telemetry'],
    fake: {
      answerRequests: [
        { method: 'GET', path: '/environment/telemetry', body: null },
      ],
    },
  },
  {
    // changes in the rewire: the folder telemetry is owned also when the pull writes no exporter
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
    id: 'telemetry pull: a category that the tenant adds fails the whole pull',
    args: ['pull', 'telemetry'],
    world: { otlp: [otlp('zion-otlp')], splunk: [], zeta: [{ id: 'one' }] },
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
    id: 'telemetry push: -c and -i push the one file that has the id as its name',
    args: ['push', 'telemetry', '-c', 'otlp', '-i', 'zion-otlp'],
    files: {
      ...exporterFile('otlp', 'zion-otlp', otlp('zion-otlp')),
      ...exporterFile('otlp', 'zion-other', otlp('zion-other')),
    },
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
    id: 'telemetry push: -i that names no file fails and sends nothing',
    args: ['push', 'telemetry', '-c', 'otlp', '-i', 'nobody'],
    files: exporterFile('otlp', 'zion-otlp', otlp('zion-otlp')),
    world: NONE,
  },
  {
    id: 'telemetry push: -i that is a path names no file, and no file above the folder is read',
    args: ['push', 'telemetry', '-c', 'otlp', '-i', '../x'],
    files: {
      ...exporterFile('otlp', 'zion-otlp', otlp('zion-otlp')),
      'telemetry/x.json': json(otlp('x')),
    },
    world: NONE,
  },
  {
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
    // changes in the rewire: a file without an id is refused (today it is put to an exporter named undefined)
    id: 'telemetry push: a file without an id is put as undefined',
    args: ['push', 'telemetry'],
    files: exporterFile('otlp', 'zion-otlp', { ...otlp('x'), id: undefined }),
    world: NONE,
  },
  {
    // changes in the rewire: a folder that is not otlp or splunk is refused (today the tenant answers for it)
    id: 'telemetry push: a folder that is no category is put to its path, and the tenant refuses it',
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
    // changes in the rewire: an id that is not a request-safe name is refused before any request (today the library refuses a dot segment and a fragment, and sends a slash and a query)
    id: 'telemetry push: an id with a dot segment or a fragment is refused by the library, an id with a slash or a query is sent',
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
    // changes in the rewire: the guard of the placeholders of ESVs reads the variables of the tenant first and refuses a file that names an ESV that the tenant does not hold, unless --allow-unresolved-esv is given
    id: 'telemetry push: a file that names an ESV that the tenant does not hold is put as it is',
    args: ['push', 'telemetry'],
    files: exporterFile(
      'otlp',
      'zion-otlp',
      otlp('zion-otlp', { endpoint: 'https://&{esv.siem-host}:4317' })
    ),
    world: NONE,
  },
  {
    // changes in the rewire: a non-empty clear token or basicAuth password is refused (the file is not pushed); a header value in a file is not a secret that the push refuses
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
