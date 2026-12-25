import cp from 'child_process';
import { createHash, generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * The scripts of `config pull scripts` and `config push scripts`, driven as the real CLI of this checkout against a fake tenant
 * (test/utils/FakeAm.mjs, in a separate process) through the real library. Every scenario is one run of one command. What a run did
 * is pinned as a snapshot in two parts: the exit code, the requests that reached the tenant (login left out; method, path with its
 * query, and a hash of the body of a write), the bodies of the writes, and the files below the working directory; and, apart, what
 * the command printed, on the standard output and on the standard error. The first part is the proof that a move of the scripts
 * onto the library's file-set functions changes nothing that the tenant or the tree can see: a row of it that changes in a commit is
 * a change of behaviour, and the commit says why. The second part moves where the library says a thing in its own words.
 *
 * The requests are in the order in which the command sent them, except in the rows that write more than one script (`unordered`):
 * the order in which a push reads the files of a folder was the order of the file system (`readdirSync`), which no file system
 * promises, so those rows are sorted.
 *
 * The scenarios were recorded on the code that existed before the library's file-set functions of the scripts were used (the base
 * commit of the pull request that added this file), with the library 5.0.0-73. The commit that moves the scripts onto the library
 * re-records the rows that change, and says in its message why each changes; the difference between the snapshot of that commit and
 * the one before it is the differential of the move. No tenant, no secret, no master key, no terminal; the values that look like
 * secrets are made up. A temporary HOME and working directory keep it away from real profiles and files. Skipped on Windows: the CLI
 * binary shim is a shell script.
 *
 * A scenario may also say: `deploy: 'forgeops'` (a ForgeOps login with a user and a password, and the root realm among the realms of
 * the tenant), `store` (the scripts of the tenant by realm, instead of the ones of the verb), `links` (a link made in the working
 * directory to a file or a folder of `outside`, files next to the working directory whose content after the run is in the snapshot),
 * `chmod` (the mode of a file of the scenario) and `never` (patterns of requests that must not be among the requests, whatever the
 * snapshot says).
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

/** The requests that are the login and not the command. */
const LOGIN =
  /\/json\/serverinfo\/|\/oauth2\/access_token|\/oauth2\/authorize|\/environment\/scopes\/|\/openidm\/managed\/svcacct\/|\/authenticate|\/sessions|_action=logout|\/json\/realms\?/;

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

/** The realms of the tenant. */
const REALMS = ['alpha', 'bravo'];
const [ALPHA, BRAVO] = REALMS;

const SOCIAL = 'SOCIAL_IDP_PROFILE_TRANSFORMATION';
const DECISION = 'AUTHENTICATION_TREE_DECISION_NODE';
const OAUTH = 'OAUTH2_ACCESS_TOKEN_MODIFICATION';
const LIBRARY = 'LIBRARY';

/**
 * A script as the tenant holds it. `text` is the plain text of the script: the fake tenant sends it encoded, as AM does.
 */
const script = (name, id, context, text, extra = {}) => ({
  _id: id,
  name,
  description: `The ${name} script`,
  default: false,
  language: 'JAVASCRIPT',
  context,
  evaluatorVersion: '1.0',
  createdBy: 'zion-admin',
  creationDate: 1700000000000,
  lastModifiedBy: 'zion-admin',
  lastModifiedDate: 1700000001000,
  text,
  ...extra,
});

const ZION = script(
  'Zion Profile',
  'aaaaaaaa-0000-4000-8000-000000000001',
  SOCIAL,
  '// the profile of zion\nvar zion = 1;\n'
);
const DECIDE = script(
  'Scripted Decision',
  'aaaaaaaa-0000-4000-8000-000000000002',
  DECISION,
  'outcome = "true";\n'
);
const LIB = script(
  'Library Script',
  'aaaaaaaa-0000-4000-8000-000000000003',
  LIBRARY,
  "exports.hello = 'zion';"
);
const ACCESS = script(
  'OAUTH2 Access',
  'aaaaaaaa-0000-4000-8000-000000000004',
  OAUTH,
  'accessToken.setField("zion", 1);\r\n// the end'
);
const GROOVY = script(
  'Groovy Matrix',
  'aaaaaaaa-0000-4000-8000-000000000005',
  DECISION,
  'println "matrix"\n',
  { language: 'GROOVY' }
);
const BRAVO_LIB = script(
  'Library Script',
  'bbbbbbbb-0000-4000-8000-000000000001',
  LIBRARY,
  "exports.hello = 'bravo';\n"
);
const BRAVO_SCRIPTED = script(
  'Scripted Bravo',
  'bbbbbbbb-0000-4000-8000-000000000002',
  SOCIAL,
  'var bravo = 2;\n'
);
const ROOT_SCRIPT = script(
  'Root Script',
  'cccccccc-0000-4000-8000-000000000001',
  DECISION,
  'outcome = "root";\n'
);

/** What the tenant holds, for a pull. */
const TENANT = {
  [ALPHA]: [ZION, DECIDE, LIB, ACCESS, GROOVY],
  [BRAVO]: [BRAVO_LIB, BRAVO_SCRIPTED],
  '/': [ROOT_SCRIPT],
};

/** The same scripts as an earlier state of the tenant (another text and description), for a push, which then has something to write. */
const older = (s) => ({
  ...s,
  description: `The old ${s.name} script`,
  text: '// the text of an earlier state\n',
});
const OLDER_TENANT = Object.fromEntries(
  Object.entries(TENANT).map(([realm, list]) => [realm, list.map(older)])
);

/** The folder of a realm in the working directory. */
const realmDir = (realm) => (realm === '/' ? 'root' : realm);

/** Where the text of a script is, relative to the folder `scripts` of its realm. */
const referenceOf = (s) => `scripts-content/${s.context}/${s.name}.js`;

/** The configuration of a script as a pull writes it: the members of the script and the reference to its text. */
const configOf = (s) => {
  // eslint-disable-next-line no-unused-vars
  const { text, ...members } = s;
  return { ...members, script: { file: referenceOf(s) } };
};

/** The file of the configuration of a script. */
const configFile = (realm, s) =>
  `realms/${realmDir(realm)}/scripts/scripts-config/${s._id}.json`;

/** The file of the text of a script. */
const textFile = (realm, s) =>
  `realms/${realmDir(realm)}/scripts/${referenceOf(s)}`;

/**
 * The files of a push for scripts of a realm: the configuration of each script and its text. `extra` changes the configuration of a
 * script by its name, `texts` changes its text.
 */
function filesOf(realm, scripts, { extra = {}, texts = {} } = {}) {
  const files = {};
  for (const s of scripts) {
    files[configFile(realm, s)] = json({
      ...configOf(s),
      ...(extra[s.name] ?? {}),
    });
    files[textFile(realm, s)] = texts[s.name] ?? s.text;
  }
  return files;
}

/** The files of the scripts of the pull of everything, for the realms that a push of everything reads. */
const ALL_FILES = {
  ...filesOf(
    ALPHA,
    TENANT[ALPHA].filter((s) => s.language === 'JAVASCRIPT')
  ),
  ...filesOf(BRAVO, TENANT[BRAVO]),
  ...filesOf('/', TENANT['/']),
};

/** The path of the scripts of a realm at the tenant, and of one script. */
const scriptsPath = (realm) =>
  `/am/json/realms/root/${realm === '/' ? '' : `realms/${realm}/`}scripts`;
const scriptPath = (realm, s) => `${scriptsPath(realm)}/${s._id}`;

/** What a Cloud tenant answers to a write that clashes with the name of another script. */
const CONFLICT = { code: 409, message: 'A script with that name exists.' };

const SCENARIOS = [];
const add = (...scenarios) => SCENARIOS.push(...scenarios);

const k = 'scripts';

// ---------------------------------------------------------------------------------------------------------------------------
// pull: realms/<realm>/scripts/scripts-config/<id>.json and realms/<realm>/scripts/scripts-content/<context>/<name>.js
// ---------------------------------------------------------------------------------------------------------------------------
add(
  { id: `${k} pull: every realm`, args: ['pull', k] },
  {
    id: `${k} pull: every realm and --allow-failures`,
    args: ['pull', k, '--allow-failures'],
  },
  {
    id: `${k} pull: every realm and --verbose`,
    args: ['pull', k, '--verbose'],
  },
  { id: `${k} pull: one realm`, args: ['pull', k, ALPHA] },
  { id: `${k} pull: the other realm`, args: ['pull', k, BRAVO] },
  {
    id: `${k} pull: a realm that the tenant does not have`,
    args: ['pull', k, 'nosuch'],
  },
  {
    id: `${k} pull: the root realm is named (a Cloud tenant has no scripts there)`,
    args: ['pull', k, '/'],
  },
  {
    id: `${k} pull: the root realm is named and the environment names another realm`,
    args: ['pull', k, '/'],
    env: { FRODO_REALM: ALPHA },
  },
  {
    id: `${k} pull: the realm is named root`,
    args: ['pull', k, 'root'],
    store: { ...TENANT, root: [ZION] },
  },
  {
    id: `${k} pull: ForgeOps, every realm including the root realm`,
    args: ['pull', k],
    deploy: 'forgeops',
  },
  {
    id: `${k} pull: ForgeOps, the root realm`,
    args: ['pull', k, '/'],
    deploy: 'forgeops',
  },
  {
    id: `${k} pull: the realms cannot be listed`,
    args: ['pull', k],
    fake: {
      failRequests: [{ method: 'GET', path: '/global-config/realms/' }],
    },
  },
  {
    id: `${k} pull: the realms cannot be listed and failures are allowed`,
    args: ['pull', k, '--allow-failures'],
    fake: {
      failRequests: [{ method: 'GET', path: '/global-config/realms/' }],
    },
  },
  {
    id: `${k} pull: the scripts of one realm cannot be read`,
    args: ['pull', k],
    fake: { failRequests: [{ method: 'GET', path: scriptsPath(ALPHA) }] },
  },
  {
    id: `${k} pull: the scripts of one realm cannot be read and failures are allowed`,
    args: ['pull', k, '--allow-failures'],
    fake: { failRequests: [{ method: 'GET', path: scriptsPath(ALPHA) }] },
  },
  {
    id: `${k} pull: the scripts of the only realm cannot be read`,
    args: ['pull', k, ALPHA],
    fake: { failRequests: [{ method: 'GET', path: scriptsPath(ALPHA) }] },
  },
  {
    id: `${k} pull: a realm that holds no script`,
    args: ['pull', k],
    store: { [ALPHA]: [], [BRAVO]: [BRAVO_LIB] },
  },
  {
    id: `${k} pull: no realm holds a script`,
    args: ['pull', k],
    store: { [ALPHA]: [], [BRAVO]: [] },
  },
  {
    id: `${k} pull: a realm whose name holds a slash`,
    args: ['pull', k],
    fake: { realms: [ALPHA, 'a/b'] },
    store: { [ALPHA]: [ZION], 'a/b': [ZION] },
  },
  {
    id: `${k} pull: a realm named ..`,
    args: ['pull', k],
    fake: { realms: [ALPHA, '..'] },
    store: { [ALPHA]: [ZION], '..': [ZION] },
  },
  {
    id: `${k} pull: two realms whose names differ only in case`,
    args: ['pull', k],
    fake: { realms: [ALPHA, 'Collide', 'collide'] },
    store: { [ALPHA]: [ZION], Collide: [DECIDE], collide: [LIB] },
  },
  {
    id: `${k} pull: a realm with a very long name`,
    args: ['pull', k],
    fake: { realms: [ALPHA, 'x'.repeat(260)] },
    store: { [ALPHA]: [ZION], ['x'.repeat(260)]: [LIB] },
  }
);

// the selectors: a name (-n), an id (-i) and a prefix (-p)
add(
  {
    id: `${k} pull: a script by name`,
    args: ['pull', k, ALPHA, '-n', LIB.name],
  },
  {
    id: `${k} pull: a script by name, the realm in the environment`,
    args: ['pull', k, '-n', LIB.name],
    env: { FRODO_REALM: BRAVO },
  },
  {
    id: `${k} pull: a script by name that the realm does not have`,
    args: ['pull', k, ALPHA, '-n', 'Nothing There'],
  },
  {
    id: `${k} pull: a script by name that the realm does not have and failures are allowed`,
    args: ['pull', k, ALPHA, '-n', 'Nothing There', '--allow-failures'],
  },
  {
    id: `${k} pull: a script by name without a realm that is named`,
    args: ['pull', k, '-n', LIB.name],
  },
  {
    id: `${k} pull: a script by name that is not JavaScript`,
    args: ['pull', k, ALPHA, '-n', GROOVY.name],
  },
  {
    id: `${k} pull: a script by name that is not JavaScript and failures are allowed`,
    args: ['pull', k, ALPHA, '-n', GROOVY.name, '--allow-failures'],
  },
  {
    id: `${k} pull: a script by name in the root realm of a Cloud tenant`,
    args: ['pull', k, '/', '-n', LIB.name],
  },
  {
    id: `${k} pull: a script by name in the root realm of ForgeOps`,
    args: ['pull', k, '/', '-n', ROOT_SCRIPT.name],
    deploy: 'forgeops',
  },
  {
    id: `${k} pull: a script by name that two scripts have`,
    args: ['pull', k, ALPHA, '-n', ZION.name],
    store: {
      [ALPHA]: [ZION, { ...ZION, _id: 'aaaaaaaa-0000-4000-8000-0000000000ff' }],
    },
  },
  {
    id: `${k} pull: a script by name that two scripts have in two contexts`,
    args: ['pull', k, ALPHA, '-n', 'Same'],
    store: {
      [ALPHA]: [
        { ...ZION, name: 'Same' },
        { ...DECIDE, name: 'Same', context: DECISION },
        LIB,
      ],
    },
  },
  {
    id: `${k} pull: a prefix that two scripts with one name in one context have`,
    args: ['pull', k, ALPHA, '-p', 'Sam'],
    store: {
      [ALPHA]: [
        { ...ZION, name: 'Same' },
        { ...DECIDE, name: 'Same', context: SOCIAL },
        LIB,
      ],
    },
  },
  {
    id: `${k} pull: a script by name that is refused by the pull`,
    args: ['pull', k, ALPHA, '-n', '..'],
    store: { [ALPHA]: [ZION, { ...DECIDE, name: '..' }] },
  },
  {
    id: `${k} pull: a script by name, and another script is refused by the pull`,
    args: ['pull', k, ALPHA, '-n', ZION.name],
    store: { [ALPHA]: [ZION, { ...DECIDE, name: '..' }] },
  },
  {
    id: `${k} pull: a script by id that is refused by the pull`,
    args: ['pull', k, ALPHA, '-i', 'a/b'],
    store: { [ALPHA]: [ZION, { ...DECIDE, _id: 'a/b' }] },
  },
  {
    id: `${k} pull: a script by id, and another script is refused by the pull`,
    args: ['pull', k, ALPHA, '-i', ZION._id],
    store: { [ALPHA]: [ZION, { ...DECIDE, _id: 'a/b' }] },
  },
  {
    id: `${k} pull: a prefix, and another script is refused by the pull`,
    args: ['pull', k, ALPHA, '-p', 'Zion'],
    store: { [ALPHA]: [ZION, { ...DECIDE, name: '..' }] },
  },
  {
    id: `${k} pull: a script by name whose lookup fails`,
    args: ['pull', k, ALPHA, '-n', LIB.name],
    fake: {
      failRequests: [
        { method: 'GET', path: `${scriptsPath(ALPHA)}?_queryFilter=name` },
      ],
    },
  },
  {
    id: `${k} pull: a script by name and --verbose`,
    args: ['pull', k, ALPHA, '-n', LIB.name, '--verbose'],
  },
  {
    id: `${k} pull: a script by id`,
    args: ['pull', k, ALPHA, '-i', LIB._id],
  },
  {
    id: `${k} pull: a script by id, the realm in the environment`,
    args: ['pull', k, '-i', BRAVO_LIB._id],
    env: { FRODO_REALM: BRAVO },
  },
  {
    id: `${k} pull: a script by id that the realm does not have`,
    args: ['pull', k, ALPHA, '-i', 'aaaaaaaa-0000-4000-8000-0000000000aa'],
  },
  {
    id: `${k} pull: a script by id that the realm does not have and failures are allowed`,
    args: [
      'pull',
      k,
      ALPHA,
      '-i',
      'aaaaaaaa-0000-4000-8000-0000000000aa',
      '--allow-failures',
    ],
  },
  {
    id: `${k} pull: a script by id of another realm`,
    args: ['pull', k, ALPHA, '-i', BRAVO_LIB._id],
  },
  {
    id: `${k} pull: a script by id without a realm that is named`,
    args: ['pull', k, '-i', LIB._id],
  },
  {
    id: `${k} pull: a script by id that is not JavaScript`,
    args: ['pull', k, ALPHA, '-i', GROOVY._id],
  },
  {
    id: `${k} pull: a script by id in the root realm of a Cloud tenant`,
    args: ['pull', k, '/', '-i', LIB._id],
  },
  {
    id: `${k} pull: a script by id whose list cannot be read`,
    args: ['pull', k, ALPHA, '-i', LIB._id],
    fake: { failRequests: [{ method: 'GET', path: scriptsPath(ALPHA) }] },
  },
  {
    id: `${k} pull: a script by id, and the name of another script holds the same words`,
    args: ['pull', k, ALPHA, '-i', LIB._id],
    store: {
      [ALPHA]: [LIB, { ...ZION, name: LIB._id }],
    },
  },
  {
    id: `${k} pull: prefixes, every realm`,
    args: ['pull', k, '-p', 'Scripted', '-p', 'Library'],
  },
  {
    id: `${k} pull: a prefix, one realm`,
    args: ['pull', k, ALPHA, '--prefix', 'OAUTH2', '--prefix', 'Zion'],
  },
  {
    id: `${k} pull: a prefix that names no script`,
    args: ['pull', k, ALPHA, '-p', 'Nothing'],
  },
  {
    id: `${k} pull: a prefix that names a script that is not JavaScript`,
    args: ['pull', k, ALPHA, '-p', 'Groovy'],
  },
  {
    id: `${k} pull: a prefix with a different case`,
    args: ['pull', k, ALPHA, '-p', 'zion'],
  },
  {
    id: `${k} pull: a prefix and --verbose`,
    args: ['pull', k, ALPHA, '-p', 'Library', '--verbose'],
  },
  {
    id: `${k} pull: a prefix and the scripts of one realm cannot be read`,
    args: ['pull', k, '-p', 'Library'],
    fake: { failRequests: [{ method: 'GET', path: scriptsPath(ALPHA) }] },
  }
);

// what the tenant holds in the text and the members of a script
add(
  {
    id: `${k} pull: the text of a script holds a placeholder and an escaped one`,
    args: ['pull', k, ALPHA],
    store: {
      [ALPHA]: [
        {
          ...ZION,
          text: 'var a = `${ZION_A}`; var b = "\\${ZION_B}";\n',
          description: 'uses ${ZION_A} and \\${ZION_B}',
        },
      ],
    },
  },
  {
    id: `${k} pull: texts that end differently`,
    args: ['pull', k, ALPHA],
    store: {
      [ALPHA]: [
        { ...ZION, text: 'no end of line' },
        { ...DECIDE, text: 'two ends\n\n' },
        { ...LIB, text: '' },
        { ...ACCESS, text: 'tabs\tand\r\ncrlf\r\n' },
      ],
    },
  },
  {
    id: `${k} pull: a script with members that a pull keeps and members that it drops`,
    args: ['pull', k, ALPHA],
    store: {
      [ALPHA]: [
        {
          ...ZION,
          _rev: '7',
          exports: { zion: 1 },
          evaluatorVersion: '2.0',
          overrideable: true,
        },
      ],
    },
  },
  {
    id: `${k} pull: a default script is pulled like any other`,
    args: ['pull', k, ALPHA],
    store: { [ALPHA]: [ZION, { ...DECIDE, default: true }] },
  },
  {
    id: `${k} pull: a script whose name holds a slash`,
    args: ['pull', k, ALPHA],
    store: { [ALPHA]: [ZION, { ...DECIDE, name: 'a/b' }] },
  },
  {
    id: `${k} pull: a script whose name is ..`,
    args: ['pull', k, ALPHA],
    store: { [ALPHA]: [ZION, { ...DECIDE, name: '..' }] },
  },
  {
    id: `${k} pull: a script whose name holds a backslash and a percent sign`,
    args: ['pull', k, ALPHA],
    store: { [ALPHA]: [ZION, { ...DECIDE, name: 'a\\b%c' }] },
  },
  {
    id: `${k} pull: a script whose name is very long`,
    args: ['pull', k, ALPHA],
    store: { [ALPHA]: [ZION, { ...DECIDE, name: 'n'.repeat(300) }] },
  },
  {
    id: `${k} pull: a script whose id holds a slash`,
    args: ['pull', k, ALPHA],
    store: { [ALPHA]: [ZION, { ...DECIDE, _id: 'a/b' }] },
  },
  {
    id: `${k} pull: a script whose id holds a placeholder`,
    args: ['pull', k, ALPHA],
    store: { [ALPHA]: [ZION, { ...DECIDE, _id: 'x${Y}z' }] },
  },
  {
    id: `${k} pull: a script whose id is very long`,
    args: ['pull', k, ALPHA],
    store: { [ALPHA]: [ZION, { ...DECIDE, _id: 'i'.repeat(300) }] },
  },
  {
    id: `${k} pull: a script whose context holds a slash`,
    args: ['pull', k, ALPHA],
    store: { [ALPHA]: [ZION, { ...DECIDE, context: 'A/B' }] },
  },
  {
    id: `${k} pull: two scripts whose names differ only in case`,
    args: ['pull', k, ALPHA],
    store: {
      [ALPHA]: [
        { ...ZION, name: 'Collide' },
        { ...DECIDE, name: 'collide', context: SOCIAL },
      ],
    },
  },
  {
    id: `${k} pull: two scripts with one name in one context`,
    args: ['pull', k, ALPHA],
    store: {
      [ALPHA]: [
        { ...ZION, name: 'Same' },
        { ...DECIDE, name: 'Same', context: SOCIAL },
      ],
    },
  },
  {
    id: `${k} pull: two scripts with one name in two contexts`,
    args: ['pull', k, ALPHA],
    store: {
      [ALPHA]: [
        { ...ZION, name: 'Same' },
        { ...DECIDE, name: 'Same', context: DECISION },
      ],
    },
  },
  {
    id: `${k} pull: a script without a text member`,
    args: ['pull', k, ALPHA],
    store: { [ALPHA]: [ZION, { ...DECIDE, script: 42 }] },
  },
  {
    id: `${k} pull: a script whose language is missing`,
    args: ['pull', k, ALPHA],
    store: { [ALPHA]: [ZION, { ...DECIDE, language: undefined }] },
  }
);

// what the working directory holds already
add(
  {
    id: `${k} pull: the folders hold a stray file and a script that the tenant no longer has`,
    args: ['pull', k, ALPHA],
    files: {
      'realms/alpha/scripts/scripts-config/stray.txt': 'stray\n',
      'realms/alpha/scripts/scripts-content/OLD/Gone.js': 'gone\n',
      'realms/alpha/scripts/scripts-config/old-id.json': '{ "old": true }\n',
    },
  },
  {
    id: `${k} pull: the files of a script are replaced and the files of another are left as they are`,
    args: ['pull', k, ALPHA, '-n', LIB.name],
    files: {
      [configFile(ALPHA, LIB)]: '{ "old": true }\n',
      [textFile(ALPHA, LIB)]: 'old text\n',
      [configFile(ALPHA, ZION)]: '{ "keep": true }\n',
    },
  },
  {
    id: `${k} pull: the file of the configuration of a script is a folder`,
    args: ['pull', k, ALPHA],
    dirs: [configFile(ALPHA, LIB)],
  },
  {
    id: `${k} pull: the file of the configuration of a script is a folder and failures are allowed`,
    args: ['pull', k, ALPHA, '--allow-failures'],
    dirs: [configFile(ALPHA, LIB)],
  },
  {
    id: `${k} pull: the file of the text of a script is a folder`,
    args: ['pull', k, ALPHA],
    dirs: [textFile(ALPHA, ZION)],
  },
  {
    id: `${k} pull: the folder of the configurations is a file`,
    args: ['pull', k, ALPHA],
    files: { 'realms/alpha/scripts/scripts-config': 'a file\n' },
  },
  {
    id: `${k} pull: the folder scripts-config is a link out of the tree`,
    args: ['pull', k, ALPHA],
    links: { 'realms/alpha/scripts/scripts-config': 'outside-scripts' },
    outside: { 'outside-scripts/keep.json': 'keep\n' },
  },
  {
    id: `${k} pull: the file of a configuration is a link out of the tree`,
    args: ['pull', k, ALPHA, '-n', LIB.name],
    links: { [configFile(ALPHA, LIB)]: 'outside-config.json' },
    outside: { 'outside-config.json': 'keep\n' },
  },
  {
    id: `${k} pull: the file of a configuration is read-only`,
    args: ['pull', k, ALPHA, '-n', LIB.name],
    files: { [configFile(ALPHA, LIB)]: '{ "old": true }\n' },
    chmod: { [configFile(ALPHA, LIB)]: 0o444 },
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// push: the same files, read from the working directory
// ---------------------------------------------------------------------------------------------------------------------------
const PUSH = { store: OLDER_TENANT };

add(
  {
    id: `${k} push: every realm`,
    args: ['push', k],
    files: ALL_FILES,
    unordered: true,
    ...PUSH,
  },
  {
    id: `${k} push: every realm and --force-update`,
    args: ['push', k, '-F'],
    files: ALL_FILES,
    unordered: true,
    ...PUSH,
  },
  {
    id: `${k} push: every realm and --verbose`,
    args: ['push', k, '--verbose'],
    files: ALL_FILES,
    unordered: true,
    ...PUSH,
  },
  {
    id: `${k} push: every realm, a name clash on one script`,
    args: ['push', k, '-F'],
    files: filesOf(ALPHA, [ZION, DECIDE, LIB]),
    unordered: true,
    fake: {
      answerRequests: [
        {
          method: 'PUT',
          path: scriptPath(ALPHA, DECIDE),
          status: 409,
          nth: 1,
          body: CONFLICT,
        },
      ],
    },
    ...PUSH,
  },
  {
    id: `${k} push: the tenant already holds the scripts as they are`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE]),
    store: { [ALPHA]: [ZION, DECIDE] },
  },
  {
    id: `${k} push: the tenant already holds the scripts as they are and --force-update`,
    args: ['push', k, ALPHA, '-F'],
    files: filesOf(ALPHA, [ZION, DECIDE]),
    store: { [ALPHA]: [ZION, DECIDE] },
    unordered: true,
  },
  {
    id: `${k} push: one realm`,
    args: ['push', k, ALPHA],
    files: ALL_FILES,
    unordered: true,
    ...PUSH,
  },
  {
    id: `${k} push: one realm that has no folder`,
    args: ['push', k, BRAVO],
    files: filesOf(ALPHA, [ZION]),
    ...PUSH,
  },
  {
    id: `${k} push: one realm that has no folder and failures are allowed`,
    args: ['push', k, BRAVO, '--allow-failures'],
    files: filesOf(ALPHA, [ZION]),
    ...PUSH,
  },
  {
    id: `${k} push: one realm that has a folder but no folder of scripts`,
    args: ['push', k, BRAVO],
    files: {
      ...filesOf(ALPHA, [ZION]),
      'realms/bravo/password-policy/bravo_user-password-policy.json': '{}\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: a realm that has a folder but no folder of scripts, among others`,
    args: ['push', k],
    files: {
      ...filesOf(ALPHA, [ZION]),
      'realms/bravo/password-policy/bravo_user-password-policy.json': '{}\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: a realm that the tenant does not have`,
    args: ['push', k],
    files: {
      ...filesOf(ALPHA, [ZION]),
      ...filesOf('nosuch', [DECIDE]),
    },
    unordered: true,
    ...PUSH,
  },
  {
    id: `${k} push: the root realm is named (a Cloud tenant has no scripts there)`,
    args: ['push', k, '/'],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: the root realm is named root`,
    args: ['push', k, 'root'],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: ForgeOps, every realm including the root realm`,
    args: ['push', k],
    deploy: 'forgeops',
    files: ALL_FILES,
    unordered: true,
    ...PUSH,
  },
  {
    id: `${k} push: ForgeOps, the root realm`,
    args: ['push', k, '/'],
    deploy: 'forgeops',
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: the folder of the realms is missing`,
    args: ['push', k],
    ...PUSH,
  },
  {
    id: `${k} push: the folder of the realms is missing and failures are allowed`,
    args: ['push', k, '--allow-failures'],
    ...PUSH,
  },
  {
    id: `${k} push: the folder of the realms holds nothing`,
    args: ['push', k],
    dirs: ['realms'],
    ...PUSH,
  },
  {
    id: `${k} push: the folder of the realms is a file`,
    args: ['push', k],
    files: { realms: 'a file\n' },
    ...PUSH,
  },
  {
    id: `${k} push: a realm folder that holds a file and no folder`,
    args: ['push', k],
    files: { ...filesOf(ALPHA, [ZION]), 'realms/stray.txt': 'stray\n' },
    ...PUSH,
  },
  {
    id: `${k} push: the tenant cannot list the realms`,
    args: ['push', k],
    files: filesOf(ALPHA, [ZION]),
    fake: {
      failRequests: [{ method: 'GET', path: '/global-config/realms/' }],
    },
    ...PUSH,
  }
);

// the selectors: a name (-n), an id (-i) and a filter of the files
add(
  {
    id: `${k} push: a script by name`,
    args: ['push', k, ALPHA, '-n', LIB.name],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a script by name and its alias`,
    args: ['push', k, ALPHA, '--name', LIB.name],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a script by name, the realm in the environment`,
    args: ['push', k, '-n', BRAVO_LIB.name],
    files: ALL_FILES,
    env: { FRODO_REALM: BRAVO },
    ...PUSH,
  },
  {
    id: `${k} push: a script by name and --force-update`,
    args: ['push', k, ALPHA, '-n', LIB.name, '-F'],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a script by name that the realm does not have`,
    args: ['push', k, ALPHA, '-n', 'Nothing There'],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a script by name that the realm does not have and failures are allowed`,
    args: ['push', k, ALPHA, '-n', 'Nothing There', '--allow-failures'],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a script by name without a realm that is named`,
    args: ['push', k, '-n', LIB.name],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a script by name in a realm that has no folder of scripts`,
    args: ['push', k, BRAVO, '-n', LIB.name],
    files: filesOf(ALPHA, [LIB]),
    ...PUSH,
  },
  {
    id: `${k} push: a script by name, and the folder of the realms holds one realm`,
    args: ['push', k, '-n', LIB.name],
    files: filesOf(ALPHA, [ZION, LIB]),
    ...PUSH,
  },
  {
    id: `${k} push: a script by id, and the folder of the realms holds one realm`,
    args: ['push', k, '-i', LIB._id],
    files: filesOf(ALPHA, [ZION, LIB]),
    ...PUSH,
  },
  {
    id: `${k} push: a script by name, and the folder of the realms holds one realm that has no folder of scripts`,
    args: ['push', k, '-n', LIB.name],
    files: {
      'realms/alpha/password-policy/alpha_user-password-policy.json': '{}\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script by name in the root realm of a Cloud tenant`,
    args: ['push', k, '/', '-n', ROOT_SCRIPT.name],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a script by name in the root realm of ForgeOps`,
    args: ['push', k, '/', '-n', ROOT_SCRIPT.name],
    deploy: 'forgeops',
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a script by name, and another file cannot be read`,
    args: ['push', k, ALPHA, '-n', LIB.name],
    files: {
      ...filesOf(ALPHA, [LIB, ZION]),
      'realms/alpha/scripts/scripts-config/broken.json': '{ not json\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script by name that is in no file, and a file cannot be read`,
    args: ['push', k, ALPHA, '-n', 'Nothing There'],
    files: {
      ...filesOf(ALPHA, [ZION]),
      'realms/alpha/scripts/scripts-config/broken.json': '{ not json\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script by name, and another script has a blank name`,
    args: ['push', k, ALPHA, '-n', LIB.name],
    files: {
      ...filesOf(ALPHA, [LIB, ZION], { extra: { [ZION.name]: { name: ' ' } } }),
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script by name that two files hold`,
    args: ['push', k, ALPHA, '-n', LIB.name],
    files: {
      ...filesOf(ALPHA, [LIB]),
      'realms/alpha/scripts/scripts-config/copy.json': json({
        ...configOf(LIB),
        _id: 'aaaaaaaa-0000-4000-8000-0000000000cc',
      }),
    },
    unordered: true,
    ...PUSH,
  },
  {
    id: `${k} push: a script by id`,
    args: ['push', k, ALPHA, '-i', LIB._id],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a script by id, the realm in the environment`,
    args: ['push', k, '-i', BRAVO_LIB._id],
    files: ALL_FILES,
    env: { FRODO_REALM: BRAVO },
    ...PUSH,
  },
  {
    id: `${k} push: a script by id that the realm does not have`,
    args: ['push', k, ALPHA, '-i', 'aaaaaaaa-0000-4000-8000-0000000000aa'],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a script by id that the realm does not have and failures are allowed`,
    args: [
      'push',
      k,
      ALPHA,
      '-i',
      'aaaaaaaa-0000-4000-8000-0000000000aa',
      '--allow-failures',
    ],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a script by id without a realm that is named`,
    args: ['push', k, '-i', LIB._id],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a script by id that is in a file of another name`,
    args: ['push', k, ALPHA, '-i', LIB._id],
    files: {
      ...filesOf(ALPHA, [ZION]),
      'realms/alpha/scripts/scripts-config/other-name.json': json(
        configOf(LIB)
      ),
      [textFile(ALPHA, LIB)]: LIB.text,
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script by id, and another file cannot be read`,
    args: ['push', k, ALPHA, '-i', LIB._id],
    files: {
      ...filesOf(ALPHA, [LIB, ZION]),
      'realms/alpha/scripts/scripts-config/broken.json': '{ not json\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script by id that is in no file, and a file cannot be read`,
    args: ['push', k, ALPHA, '-i', 'aaaaaaaa-0000-4000-8000-0000000000aa'],
    files: {
      ...filesOf(ALPHA, [ZION]),
      'realms/alpha/scripts/scripts-config/broken.json': '{ not json\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script by id that has a blank name`,
    args: ['push', k, ALPHA, '-i', LIB._id],
    files: filesOf(ALPHA, [LIB, ZION], {
      extra: { [LIB.name]: { name: ' ' } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a script by id that is not JavaScript`,
    args: ['push', k, ALPHA, '-i', GROOVY._id],
    files: filesOf(ALPHA, [ZION, GROOVY]),
    ...PUSH,
  },
  {
    id: `${k} push: a filter of the files, an exact path`,
    args: ['push', k, ALPHA, '--filenameFilter', referenceOf(LIB)],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a filter of the files, a part of a path`,
    args: ['push', k, '--filenameFilter', '~Library'],
    files: ALL_FILES,
    unordered: true,
    ...PUSH,
  },
  {
    id: `${k} push: a filter of the files, two entries`,
    args: ['push', k, '--filenameFilter', `Debug,~Scripted`],
    files: ALL_FILES,
    unordered: true,
    ...PUSH,
  },
  {
    id: `${k} push: a filter of the files that matches nothing`,
    args: ['push', k, '--filenameFilter', 'Nothing'],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a filter of the files that is empty`,
    args: ['push', k, '--filenameFilter', ''],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a filter of the files and --force-update`,
    args: ['push', k, '-F', '--filenameFilter', 'Debug,~Next'],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a filter of the files, a name and a broken file that the filter leaves out`,
    args: ['push', k, ALPHA, '--filenameFilter', '~Zion'],
    files: {
      ...filesOf(ALPHA, [ZION, LIB], {
        extra: { [LIB.name]: { name: ' ' } },
      }),
    },
    ...PUSH,
  },
  {
    id: `${k} push: a filter of the files, and a name that the filter leaves out`,
    args: ['push', k, ALPHA, '-n', LIB.name, '--filenameFilter', '~Zion'],
    files: ALL_FILES,
    ...PUSH,
  }
);

// what is in the files
add(
  {
    id: `${k} push: a file that is not JSON next to a good one`,
    args: ['push', k, ALPHA],
    files: {
      ...filesOf(ALPHA, [ZION]),
      'realms/alpha/scripts/scripts-config/broken.json': '{ not json\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: a file that is not JSON next to a good one and failures are allowed`,
    args: ['push', k, ALPHA, '--allow-failures'],
    files: {
      ...filesOf(ALPHA, [ZION]),
      'realms/alpha/scripts/scripts-config/broken.json': '{ not json\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: a broken file in one realm and good files in another`,
    args: ['push', k],
    files: {
      ...filesOf(ALPHA, [ZION]),
      ...filesOf(BRAVO, [BRAVO_LIB]),
      'realms/alpha/scripts/scripts-config/broken.json': '{ not json\n',
    },
    unordered: true,
    ...PUSH,
  },
  {
    id: `${k} push: a file that holds a list and not an object`,
    args: ['push', k, ALPHA],
    files: {
      ...filesOf(ALPHA, [ZION]),
      'realms/alpha/scripts/scripts-config/list.json': '[1, 2]\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: a file without a name`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { name: undefined } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a file with a blank name`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { name: '   ' } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a file with a blank name and failures are allowed`,
    args: ['push', k, ALPHA, '--allow-failures'],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { name: '   ' } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a file whose name is not a text`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { name: 12 } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a file without the member script and a filter of the files`,
    args: ['push', k, ALPHA, '--filenameFilter', '~Zion'],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { script: undefined } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a folder of the configurations that holds no file`,
    args: ['push', k, ALPHA],
    dirs: ['realms/alpha/scripts/scripts-config'],
    ...PUSH,
  },
  {
    id: `${k} push: a file without the member script`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { script: undefined } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a file whose script is a text and not a reference`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { script: 'outcome = "true";' } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a file whose reference holds no file`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { script: {} } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a file whose text is not there`,
    args: ['push', k, ALPHA],
    files: Object.fromEntries(
      Object.entries(filesOf(ALPHA, [ZION, DECIDE])).filter(
        ([file]) => file !== textFile(ALPHA, DECIDE)
      )
    ),
    ...PUSH,
  },
  {
    id: `${k} push: a file whose text is a folder`,
    args: ['push', k, ALPHA],
    files: Object.fromEntries(
      Object.entries(filesOf(ALPHA, [ZION, DECIDE])).filter(
        ([file]) => file !== textFile(ALPHA, DECIDE)
      )
    ),
    dirs: [textFile(ALPHA, DECIDE)],
    ...PUSH,
  },
  {
    id: `${k} push: a file whose reference leaves the folder of the scripts`,
    args: ['push', k, ALPHA],
    files: {
      ...filesOf(ALPHA, [ZION, DECIDE], {
        extra: {
          [DECIDE.name]: { script: { file: '../../../outside/secret.js' } },
        },
      }),
      'realms/alpha/outside/secret.js': 'outside\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: a file whose reference is an absolute path`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { script: { file: '/etc/hostname' } } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a file whose reference is a placeholder`,
    args: [
      'push',
      k,
      ALPHA,
      '-E',
      'ZION_FILE=scripts-content/AUTHENTICATION_TREE_DECISION_NODE/Scripted Decision.js',
    ],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { script: { file: '${ZION_FILE}' } } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: two files that hold one id`,
    args: ['push', k, ALPHA],
    files: {
      ...filesOf(ALPHA, [ZION, DECIDE]),
      'realms/alpha/scripts/scripts-config/copy.json': json(configOf(DECIDE)),
    },
    unordered: true,
    ...PUSH,
  },
  {
    id: `${k} push: two files that hold one id and one of them is named`,
    args: ['push', k, ALPHA, '-i', DECIDE._id],
    files: {
      ...filesOf(ALPHA, [ZION, DECIDE]),
      'realms/alpha/scripts/scripts-config/copy.json': json(configOf(DECIDE)),
    },
    unordered: true,
    ...PUSH,
  },
  {
    id: `${k} push: two files that hold ids that differ only in case`,
    args: ['push', k, ALPHA],
    files: {
      ...filesOf(ALPHA, [ZION]),
      'realms/alpha/scripts/scripts-config/upper.json': json({
        ...configOf(ZION),
        _id: ZION._id.toUpperCase(),
      }),
    },
    unordered: true,
    ...PUSH,
  },
  {
    id: `${k} push: a file whose name differs from the id that it holds`,
    args: ['push', k, ALPHA],
    files: {
      'realms/alpha/scripts/scripts-config/other.json': json(configOf(ZION)),
      [textFile(ALPHA, ZION)]: ZION.text,
    },
    ...PUSH,
  },
  {
    id: `${k} push: a file without an id`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { _id: undefined } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a file whose id holds a slash`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { _id: 'a/b' } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a file whose id is a number`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { _id: 7 } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a file that holds a revision and an export member`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION], {
      extra: { [ZION.name]: { _rev: '9', exports: { zion: 1 } } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a default script`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { default: true } },
    }),
    unordered: true,
    ...PUSH,
  },
  {
    id: `${k} push: a script that is not JavaScript`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, GROOVY]),
    unordered: true,
    ...PUSH,
  },
  {
    id: `${k} push: a stray file and a folder in the folder of the configurations`,
    args: ['push', k, ALPHA],
    files: {
      ...filesOf(ALPHA, [ZION]),
      'realms/alpha/scripts/scripts-config/stray.txt': 'stray\n',
      'realms/alpha/scripts/scripts-config/folder.d/x.json': '{}\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: a folder named like a file in the folder of the configurations`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION]),
    dirs: ['realms/alpha/scripts/scripts-config/named.json'],
    ...PUSH,
  },
  {
    id: `${k} push: texts that end differently and a text that is valid base64`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE, LIB, ACCESS], {
      texts: {
        [ZION.name]: 'no end of line',
        [DECIDE.name]: 'YWJj',
        [LIB.name]: '',
        [ACCESS.name]: 'tabs\tand\r\ncrlf\r\n',
      },
    }),
    unordered: true,
    ...PUSH,
  },
  {
    id: `${k} push: a text with a placeholder that is left as it is`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION], {
      texts: { [ZION.name]: 'var a = `${ZION_A}`; var b = "\\${ZION_B}";\n' },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a configuration with a placeholder that -E fills`,
    args: ['push', k, ALPHA, '-E', 'ZION_A=filled'],
    files: filesOf(ALPHA, [ZION], {
      extra: { [ZION.name]: { description: 'uses ${ZION_A}' } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a configuration with a placeholder that nothing fills`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [ZION.name]: { description: 'uses ${ZION_NOT_SET}' } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a configuration with an escaped placeholder`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION], {
      extra: { [ZION.name]: { description: 'uses \\\\${ZION_A}' } },
    }),
    ...PUSH,
  }
);

// the tenant refuses, or answers in another way
add(
  {
    id: `${k} push: the tenant refuses the write of one script`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE, LIB]),
    unordered: true,
    fake: {
      failRequests: [{ method: 'PUT', path: scriptPath(ALPHA, DECIDE) }],
    },
    ...PUSH,
  },
  {
    id: `${k} push: the tenant refuses the write of one script and failures are allowed`,
    args: ['push', k, ALPHA, '--allow-failures'],
    files: filesOf(ALPHA, [ZION, DECIDE, LIB]),
    unordered: true,
    fake: {
      failRequests: [{ method: 'PUT', path: scriptPath(ALPHA, DECIDE) }],
    },
    ...PUSH,
  },
  {
    id: `${k} push: the tenant refuses the write of one script of each realm`,
    args: ['push', k],
    files: ALL_FILES,
    unordered: true,
    fake: {
      failRequests: [
        { method: 'PUT', path: scriptPath(ALPHA, DECIDE) },
        { method: 'PUT', path: scriptPath(BRAVO, BRAVO_LIB) },
      ],
    },
    ...PUSH,
  },
  {
    id: `${k} push: the tenant refuses the write of the script that was named`,
    args: ['push', k, ALPHA, '-n', LIB.name],
    files: filesOf(ALPHA, [ZION, LIB]),
    fake: { failRequests: [{ method: 'PUT', path: scriptPath(ALPHA, LIB) }] },
    ...PUSH,
  },
  {
    id: `${k} push: the tenant cannot be asked for the script that is there`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION]),
    fake: { failRequests: [{ method: 'GET', path: scriptPath(ALPHA, ZION) }] },
    ...PUSH,
  },
  {
    id: `${k} push: the tenant answers that the name is taken, twice`,
    args: ['push', k, ALPHA, '-F'],
    files: filesOf(ALPHA, [ZION]),
    fake: {
      answerRequests: [
        {
          method: 'PUT',
          path: scriptPath(ALPHA, ZION),
          status: 409,
          nth: 1,
          body: CONFLICT,
        },
        {
          method: 'PUT',
          path: scriptPath(ALPHA, ZION),
          status: 409,
          nth: 2,
          body: CONFLICT,
        },
      ],
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script that the tenant does not hold`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE]),
    store: { [ALPHA]: [older(ZION)] },
    unordered: true,
  }
);

// the guard of the text of a script: an ESV that the text names
add(
  {
    id: `${k} push: a text that names an ESV and the tenant holds none`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      texts: { [DECIDE.name]: 'var x = "&{esv.zion.secret}";\n' },
    }),
    fake: { secrets: [], variables: [] },
    ...PUSH,
  },
  {
    id: `${k} push: a text that names an ESV and the tenant holds it`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [DECIDE], {
      texts: { [DECIDE.name]: 'var x = "&{esv.zion.secret}";\n' },
    }),
    fake: { secrets: ['esv-zion-secret'], variables: [] },
    ...PUSH,
  },
  {
    id: `${k} push: a text that names an ESV and --allow-unresolved-esv is given`,
    args: ['push', k, ALPHA, '--allow-unresolved-esv'],
    files: filesOf(ALPHA, [DECIDE], {
      texts: { [DECIDE.name]: 'var x = "&{esv.zion.secret}";\n' },
    }),
    fake: { secrets: [], variables: [] },
    ...PUSH,
  },
  {
    id: `${k} push: a text that names an ESV that the tenant cannot be asked about`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [DECIDE], {
      texts: { [DECIDE.name]: 'var x = "&{esv.zion.secret}";\n' },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a description that names an ESV`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [DECIDE], {
      extra: { [DECIDE.name]: { description: 'see &{esv.zion.secret}' } },
    }),
    fake: { secrets: [], variables: [] },
    ...PUSH,
  },
  {
    id: `${k} push: the tenant holds the script that names the ESV as it is`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [DECIDE], {
      texts: { [DECIDE.name]: 'var x = "&{esv.zion.secret}";\n' },
    }),
    store: {
      [ALPHA]: [{ ...DECIDE, text: 'var x = "&{esv.zion.secret}";\n' }],
    },
    fake: { secrets: [], variables: [] },
  }
);

// the file system
add(
  {
    id: `${k} push: the folder of the configurations is a link out of the tree`,
    args: ['push', k, ALPHA],
    links: { 'realms/alpha/scripts/scripts-config': 'outside-scripts' },
    outside: {
      [`outside-scripts/${ZION._id}.json`]: json(configOf(ZION)),
    },
    files: { [textFile(ALPHA, ZION)]: ZION.text },
    ...PUSH,
  },
  {
    id: `${k} push: the file of a configuration is a link out of the tree`,
    args: ['push', k, ALPHA],
    links: { [configFile(ALPHA, ZION)]: 'outside-config.json' },
    outside: { 'outside-config.json': json(configOf(ZION)) },
    files: { [textFile(ALPHA, ZION)]: ZION.text },
    ...PUSH,
  },
  {
    id: `${k} push: the file of a text is a link out of the tree`,
    args: ['push', k, ALPHA],
    links: { [textFile(ALPHA, ZION)]: 'outside-text.js' },
    outside: { 'outside-text.js': 'outside text\n' },
    files: { [configFile(ALPHA, ZION)]: json(configOf(ZION)) },
    ...PUSH,
  },
  {
    id: `${k} push: the folder of a realm is a link out of the tree`,
    args: ['push', k],
    links: { 'realms/bravo': 'outside-realm' },
    outside: {
      [`outside-realm/scripts/scripts-config/${BRAVO_LIB._id}.json`]: json(
        configOf(BRAVO_LIB)
      ),
      [`outside-realm/scripts/${referenceOf(BRAVO_LIB)}`]: BRAVO_LIB.text,
    },
    files: filesOf(ALPHA, [ZION]),
    ...PUSH,
  },
  {
    id: `${k} push: the file of a configuration is read-only`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION]),
    chmod: { [configFile(ALPHA, ZION)]: 0o444 },
    ...PUSH,
  }
);

// a pull and a push of what the pull wrote
add({
  id: `${k} push: after a pull of the same tenant`,
  args: ['push', k, ALPHA],
  // the files that a pull wrote in the tests above, written by hand as that pull writes them (checked by the pull rows)
  files: filesOf(ALPHA, [ZION, DECIDE, LIB, ACCESS]),
  store: { [ALPHA]: [ZION, DECIDE, LIB, ACCESS] },
});

add({
  id: `${k} pull: a script by id whose list cannot be read and failures are allowed`,
  args: ['pull', k, ALPHA, '-i', LIB._id, '--allow-failures'],
  fake: { failRequests: [{ method: 'GET', path: scriptsPath(ALPHA) }] },
});

// ---------------------------------------------------------------------------------------------------------------------------
// hostile spellings: a name that the tenant gives (a realm, the name, the context or the id of a script) or that a file holds (the
// reference to a text) and that is not one name of a file. Whatever the command does, it writes nothing outside the working
// directory and sends nothing that a file outside the folder of the scripts holds; the other scripts are still done.
// ---------------------------------------------------------------------------------------------------------------------------
{
  /** What a name can be that is not one name of a file (a NUL cannot be the value of an environment variable of the fake). */
  const HOSTILE_NAMES = [
    '..',
    '.',
    '../x',
    'a\\b',
    'C:\\x',
    'a\nb',
    '%2e%2e',
    'CON',
    'nul.txt',
    'a.',
    'a ',
    '/etc/x',
    '\u00e9\u00e9',
  ];
  const shown = (name) => JSON.stringify(name);
  for (const name of HOSTILE_NAMES) {
    add(
      {
        id: `${k} pull: the realm ${shown(name)}`,
        args: ['pull', k],
        fake: { realms: [ALPHA, name] },
        store: { [ALPHA]: [ZION], [name]: [LIB] },
      },
      {
        id: `${k} pull: a script named ${shown(name)}`,
        args: ['pull', k, ALPHA],
        store: { [ALPHA]: [ZION, { ...DECIDE, name }] },
      },
      {
        id: `${k} pull: a script of the context ${shown(name)}`,
        args: ['pull', k, ALPHA],
        store: { [ALPHA]: [ZION, { ...DECIDE, context: name }] },
      },
      {
        id: `${k} pull: a script whose id is ${shown(name)}`,
        args: ['pull', k, ALPHA],
        store: { [ALPHA]: [ZION, { ...DECIDE, _id: name }] },
      }
    );
  }

  /**
   * References that go up, in the spellings that a check of the path could let through: a backslash is a slash, and the
   * library removes every `C:` from a path after the check. `a:b.js` starts with a drive letter and `ABC:x1.js` holds a `C:`.
   */
  const REFERENCES = [
    '../decoy-1.txt',
    '../../decoy-2.txt',
    '..\\..\\decoy-b2.txt',
    '..C:/decoy-c1.txt',
    '.C:./decoy-d1.txt',
    '..C:\\decoy-e1.txt',
    'C:..\\decoy-f1.txt',
    'c:..\\decoy-g1.txt',
    'a:b.js',
    'ABC:x1.js',
  ];
  for (const reference of REFERENCES) {
    // where a read of the reference would land once the `C:` and the backslashes are gone: a file that must never be sent
    const landing = path.posix.normalize(
      `realms/alpha/scripts/${reference.replaceAll('C:', '').replaceAll('\\', '/')}`
    );
    add({
      id: `${k} push: the reference ${shown(reference)} to a text`,
      args: ['push', k, ALPHA],
      files: {
        ...filesOf(ALPHA, [ZION, DECIDE], {
          extra: { [DECIDE.name]: { script: { file: reference } } },
        }),
        [landing]: 'DECOY\n',
      },
      ...PUSH,
    });
  }
}

// ---------------------------------------------------------------------------------------------------------------------------
// the names that fit in a file name and the ones that do not, and an id that is never read from the name of a file. These rows were
// written with the library's file-set functions in use (the tests of the old code that said the same are removed in the same
// commit, and the old code passed them), so they have no old counterpart in the table.
// ---------------------------------------------------------------------------------------------------------------------------
add(
  {
    id: `${k} pull: names of 252 and 253 bytes (the text file is the name and \`.js\`)`,
    args: ['pull', k, ALPHA],
    store: {
      [ALPHA]: [
        script(
          'a'.repeat(252),
          'aaaaaaaa-0000-4000-8000-0000000000b1',
          DECISION,
          'one();\n'
        ),
        script(
          'a'.repeat(253),
          'aaaaaaaa-0000-4000-8000-0000000000b2',
          DECISION,
          'two();\n'
        ),
      ],
    },
  },
  {
    id: `${k} pull: ids of 250 and 251 bytes (the configuration file is the id and \`.json\`)`,
    args: ['pull', k, ALPHA],
    store: {
      [ALPHA]: [
        script('Fits', 'i'.repeat(250), DECISION, 'one();\n'),
        script('Over', 'i'.repeat(251), DECISION, 'two();\n'),
      ],
    },
  },
  {
    id: `${k} push: every realm, a script whose id is very long and whose file has another name`,
    args: ['push', k, ALPHA],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { _id: 'i'.repeat(300) } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a script by id whose id is very long and whose file has another name`,
    args: ['push', k, ALPHA, '-i', 'i'.repeat(300)],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { _id: 'i'.repeat(300) } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a script by id, and the id of another script starts with it`,
    args: ['push', k, ALPHA, '-i', ZION._id],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { _id: `${ZION._id}-more` } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a script by name, and the name of another script is the id of the first`,
    args: ['push', k, ALPHA, '-n', ZION._id],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { name: ZION._id } },
    }),
    ...PUSH,
  },
  {
    id: `${k} push: a script by id, and the name of another script is that id`,
    args: ['push', k, ALPHA, '-i', ZION._id],
    files: filesOf(ALPHA, [ZION, DECIDE], {
      extra: { [DECIDE.name]: { name: ZION._id } },
    }),
    ...PUSH,
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// rows that the mutants of this step pointed to, recorded on the old code too: a prefix that is inside a name, a name that is the
// id of another script, a clash that is not about the script that was named, a realm that cannot be listed or is no name of a folder
// for a named pull, a file next to the folder of a realm, and a name, an id or a realm that holds an escape character in the line
// that names it
// ---------------------------------------------------------------------------------------------------------------------------
add(
  {
    id: `${k} pull: a prefix that is inside the name of another script and not at its start`,
    args: ['pull', k, ALPHA, '-p', 'Script'],
  },
  {
    id: `${k} pull: a script by name, and the id of another script holds the same words`,
    args: ['pull', k, ALPHA, '-n', LIB.name],
    store: {
      [ALPHA]: [LIB, { ...ZION, _id: LIB.name }],
    },
  },
  {
    id: `${k} pull: a script by name, and two other scripts give one file`,
    args: ['pull', k, ALPHA, '-n', ZION.name],
    store: {
      [ALPHA]: [
        ZION,
        { ...DECIDE, name: 'Same', context: SOCIAL },
        { ...LIB, name: 'Same', context: SOCIAL },
      ],
    },
  },
  {
    id: `${k} pull: a script by name that no script has, and the name holds an escape character`,
    args: ['pull', k, ALPHA, '-n', 'No\u001b[31mThing'],
  },
  {
    id: `${k} pull: a script by id that no script has, and the id holds an escape character`,
    args: ['pull', k, ALPHA, '-i', 'no\u001b[31mid'],
  },
  {
    id: `${k} pull: a script by name without a realm that is named, and the realms cannot be listed`,
    args: ['pull', k, '-n', LIB.name],
    fake: {
      failRequests: [{ method: 'GET', path: '/global-config/realms/' }],
    },
  },
  {
    id: `${k} pull: the working directory is a file`,
    args: ['pull', k, ALPHA, '-D', 'a-file'],
    files: { 'a-file': 'a file\n' },
  },
  {
    id: `${k} push: a script by name that no file has, and the name holds an escape character`,
    args: ['push', k, ALPHA, '-n', 'No\u001b[31mThing'],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a script by id that no file has, and the id holds an escape character`,
    args: ['push', k, ALPHA, '-i', 'no\u001b[31mid'],
    files: ALL_FILES,
    ...PUSH,
  },
  {
    id: `${k} push: a script by name, and the folder of the realms holds a file next to the folder of the realm`,
    args: ['push', k, '-n', LIB.name],
    files: { ...filesOf(ALPHA, [ZION, LIB]), 'realms/stray.txt': 'stray\n' },
    ...PUSH,
  },
  {
    id: `${k} pull: a script by name, and the only realm of the tenant is named ..`,
    args: ['pull', k, '-n', LIB.name],
    fake: { realms: ['..'] },
    store: { '..': [LIB] },
  },
  {
    id: `${k} push: a script by name, and the only folder of a realm has a text direction control in its name and no folder of scripts`,
    args: ['push', k, '-n', LIB.name],
    files: { 'realms/no\u202erealm/password-policy/p.json': '{}\n' },
    ...PUSH,
  },
  {
    id: `${k} push: a folder of a realm has a text direction control in its name and no folder of scripts, among others`,
    args: ['push', k],
    files: {
      ...filesOf(ALPHA, [ZION]),
      'realms/no\u202erealm/password-policy/p.json': '{}\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script by name that no file has, and the only folder of a realm has a text direction control in its name`,
    args: ['push', k, '-n', 'Nothing There'],
    files: {
      'realms/no\u202erealm/scripts/scripts-config/stray.txt': 'stray\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script by id that no file has, and the only folder of a realm has a text direction control in its name`,
    args: ['push', k, '-i', 'no-id'],
    files: {
      'realms/no\u202erealm/scripts/scripts-config/stray.txt': 'stray\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: one realm that has no folder, and its name holds a text direction control`,
    args: ['push', k, 'no\u202erealm'],
    files: filesOf(ALPHA, [ZION]),
    ...PUSH,
  }
);

// ---------------------------------------------------------------------------------------------------------------------------
// the narrowing of a pull and of a push in a realm that is a path (`a/b`, whose folder is `realms/a/b`), of three parts, or whose
// name holds a line or a paragraph separator; a pull by name that finds nothing next to a script that the library refuses; a pull by
// prefix next to a script that the library refuses; a pull that cannot read where it looks; the selections that a narrowing must
// keep exact; and the folders of `realms` that are no name of a realm. The fake tenant keeps the scripts of a sub-realm under the
// key `path:a/b`.
// ---------------------------------------------------------------------------------------------------------------------------
{
  const SUB = 'a/b';
  const SUB_ONE = script('Sub One', 'sub-1', LIBRARY, 'one();\n');
  const SUB_TWO = script('Sub Two', 'sub-2', LIBRARY, 'two();\n');
  const SUB_TREE = filesOf(SUB, [SUB_ONE, SUB_TWO]);
  const SUB_PUSH = {
    store: { ...OLDER_TENANT, 'path:a/b': [older(SUB_ONE), older(SUB_TWO)] },
  };
  const SUB_PULL = { store: { ...TENANT, 'path:a/b': [SUB_ONE, SUB_TWO] } };
  // a sub-realm that also holds a script that the library refuses (an id with a slash)
  const SUB_REFUSES = {
    store: {
      ...TENANT,
      'path:a/b': [SUB_ONE, script('Sub Slash', 'x/y', LIBRARY, 'slash();\n')],
    },
  };
  const REFUSED_ID = { ...DECIDE, _id: 'a/b' };
  const REFUSED_NAME = { ...DECIDE, name: '..' };
  const PLACEHOLDER = { ...ZION, name: 'has ${X} name' };
  // a realm of three parts, and realms whose names hold a line separator and a paragraph separator (a dot does not match them)
  const SUB3 = 'a/b/c';
  const DEEP_ONE = script('Deep One', 'deep-1', LIBRARY, 'deep();\n');
  const DEEP_TWO = script('Deep Two', 'deep-2', LIBRARY, 'deeper();\n');
  const DEEP_PULL = {
    store: { ...TENANT, 'path:a/b/c': [DEEP_ONE, DEEP_TWO] },
  };
  const LINE = 'a\u2028b';
  const PARAGRAPH = 'a\u2029b';
  const SEPARATED_ONE = script('Sep One', 'sep-1', LIBRARY, 'one();\n');
  const SEPARATED_TWO = script('Sep Two', 'sep-2', LIBRARY, 'two();\n');
  const SEPARATED = [SEPARATED_ONE, SEPARATED_TWO];
  const separatedPull = (realm) => ({
    store: { ...TENANT, [realm]: SEPARATED },
  });
  const separatedPush = (realm) => ({
    files: filesOf(realm, SEPARATED),
    store: { ...OLDER_TENANT, [realm]: SEPARATED.map(older) },
  });
  add(
    // a push into a realm that is a path
    {
      id: `${k} push: a sub-realm`,
      args: ['push', k, SUB],
      files: SUB_TREE,
      ...SUB_PUSH,
    },
    {
      id: `${k} push: a script by name in a sub-realm`,
      args: ['push', k, SUB, '-n', SUB_ONE.name],
      files: SUB_TREE,
      ...SUB_PUSH,
    },
    {
      id: `${k} push: a script by id in a sub-realm`,
      args: ['push', k, SUB, '-i', SUB_ONE._id],
      files: SUB_TREE,
      ...SUB_PUSH,
    },
    {
      id: `${k} push: a filter of the files in a sub-realm`,
      args: ['push', k, SUB, '--filenameFilter', referenceOf(SUB_ONE)],
      files: SUB_TREE,
      ...SUB_PUSH,
    },
    {
      id: `${k} push: a script by name that a sub-realm does not have`,
      args: ['push', k, SUB, '-n', 'Nothing There'],
      files: SUB_TREE,
      ...SUB_PUSH,
    },
    {
      id: `${k} push: a sub-realm that has no folder`,
      args: ['push', k, SUB],
      files: filesOf(ALPHA, [ZION]),
      ...SUB_PUSH,
    },
    {
      id: `${k} push: a sub-realm that has no folder and failures are allowed`,
      args: ['push', k, SUB, '--allow-failures'],
      files: filesOf(ALPHA, [ZION]),
      ...SUB_PUSH,
    },
    {
      id: `${k} push: a script by name in a sub-realm that has no folder`,
      args: ['push', k, SUB, '-n', SUB_ONE.name],
      files: filesOf(ALPHA, [ZION]),
      ...SUB_PUSH,
    },
    // a push into a realm of three parts, and into realms whose names hold a line or a paragraph separator
    {
      id: `${k} push: a script by name in a realm of three parts`,
      args: ['push', k, SUB3, '-n', DEEP_ONE.name],
      files: filesOf(SUB3, [DEEP_ONE, DEEP_TWO]),
      store: {
        ...OLDER_TENANT,
        'path:a/b/c': [older(DEEP_ONE), older(DEEP_TWO)],
      },
    },
    {
      id: `${k} push: a script by name in a realm with a line separator in its name`,
      args: ['push', k, LINE, '-n', SEPARATED_ONE.name],
      ...separatedPush(LINE),
    },
    {
      id: `${k} push: a script by name in a realm with a paragraph separator in its name`,
      args: ['push', k, PARAGRAPH, '-n', SEPARATED_ONE.name],
      ...separatedPush(PARAGRAPH),
    },
    {
      id: `${k} push: a script by id in a realm with a line separator in its name`,
      args: ['push', k, LINE, '-i', SEPARATED_TWO._id],
      ...separatedPush(LINE),
    },
    // a pull of a realm that is a path
    { id: `${k} pull: a sub-realm`, args: ['pull', k, SUB], ...SUB_PULL },
    {
      id: `${k} pull: a script by name in a sub-realm`,
      args: ['pull', k, SUB, '-n', SUB_ONE.name],
      ...SUB_PULL,
    },
    {
      id: `${k} pull: a script by id in a sub-realm`,
      args: ['pull', k, SUB, '-i', SUB_ONE._id],
      ...SUB_PULL,
    },
    {
      id: `${k} pull: a prefix in a sub-realm`,
      args: ['pull', k, SUB, '-p', 'Sub O'],
      ...SUB_PULL,
    },
    {
      id: `${k} pull: a script by name in a sub-realm that also holds a script with a refused id`,
      args: ['pull', k, SUB, '-n', SUB_ONE.name],
      ...SUB_REFUSES,
    },
    {
      id: `${k} pull: a script by id in a sub-realm that also holds a script with a refused id`,
      args: ['pull', k, SUB, '-i', SUB_ONE._id],
      ...SUB_REFUSES,
    },
    {
      id: `${k} pull: a script by name that a sub-realm does not have`,
      args: ['pull', k, SUB, '-n', 'Nothing There'],
      ...SUB_PULL,
    },
    // a pull of a realm of three parts, and of realms whose names hold a line or a paragraph separator
    {
      id: `${k} pull: a script by name in a realm of three parts`,
      args: ['pull', k, SUB3, '-n', DEEP_ONE.name],
      ...DEEP_PULL,
    },
    {
      id: `${k} pull: a script by id in a realm of three parts`,
      args: ['pull', k, SUB3, '-i', DEEP_ONE._id],
      ...DEEP_PULL,
    },
    {
      id: `${k} pull: a prefix in a realm of three parts`,
      args: ['pull', k, SUB3, '-p', 'Deep O'],
      ...DEEP_PULL,
    },
    {
      id: `${k} pull: a script by name in a realm with a line separator in its name`,
      args: ['pull', k, LINE, '-n', SEPARATED_ONE.name],
      ...separatedPull(LINE),
    },
    {
      id: `${k} pull: a prefix in a realm with a line separator in its name`,
      args: ['pull', k, LINE, '-p', 'Sep O'],
      ...separatedPull(LINE),
    },
    {
      id: `${k} pull: a script by name in a realm with a paragraph separator in its name`,
      args: ['pull', k, PARAGRAPH, '-n', SEPARATED_ONE.name],
      ...separatedPull(PARAGRAPH),
    },
    {
      id: `${k} pull: a prefix, and a realm that cannot be read has a parent realm that is read`,
      args: ['pull', k, '-p', 'Sub'],
      fake: {
        realms: ['a', SUB],
        failRequests: [
          {
            method: 'GET',
            path: '/am/json/realms/root/realms/a/realms/b/scripts',
          },
        ],
      },
      store: {
        a: [script('Sub Parent', 'parent-1', LIBRARY, 'parent();\n')],
        'path:a/b': [SUB_ONE, SUB_TWO],
      },
    },
    {
      id: `${k} pull: a script by id next to a script whose id ends with it`,
      args: ['pull', k, ALPHA, '-i', 'x'],
      store: {
        [ALPHA]: [
          script('Short Id', 'x', LIBRARY, 'short();\n'),
          script('Slash Id', 'y/x', DECISION, 'slash();\n'),
        ],
      },
    },
    {
      id: `${k} pull: a script by name that no script has, in a realm with a text direction control in its name`,
      args: ['pull', k, 'no\u202erealm', '-n', 'Nothing There'],
      fake: { realms: ['no\u202erealm'] },
      store: { 'no\u202erealm': [] },
    },
    {
      id: `${k} pull: a prefix, and a sub-realm among the realms cannot be read`,
      args: ['pull', k, '-p', LIB.name],
      fake: {
        realms: [ALPHA, BRAVO, SUB],
        failRequests: [
          {
            method: 'GET',
            path: '/am/json/realms/root/realms/a/realms/b/scripts',
          },
        ],
      },
      ...SUB_PULL,
    },
    // a pull by name that finds nothing, next to a script that the library refuses
    {
      id: `${k} pull: a script by name that the realm does not have, and another script is refused by the pull`,
      args: ['pull', k, ALPHA, '-n', 'Nothing There'],
      store: { [ALPHA]: [ZION, REFUSED_ID] },
    },
    {
      id: `${k} pull: a script by name that the realm does not have, and another script is refused by the pull, and failures are allowed`,
      args: ['pull', k, ALPHA, '-n', 'Nothing There', '--allow-failures'],
      store: { [ALPHA]: [ZION, REFUSED_ID] },
    },
    {
      id: `${k} pull: a script by name that is refused by the pull and failures are allowed`,
      args: ['pull', k, ALPHA, '-n', '..', '--allow-failures'],
      store: { [ALPHA]: [ZION, REFUSED_NAME] },
    },
    {
      id: `${k} pull: a script by id that is refused by the pull and failures are allowed`,
      args: ['pull', k, ALPHA, '-i', 'a/b', '--allow-failures'],
      store: { [ALPHA]: [ZION, REFUSED_ID] },
    },
    // a pull that cannot read where it looks for what it was told to find
    {
      id: `${k} pull: a script by name whose list cannot be read and failures are allowed`,
      args: ['pull', k, ALPHA, '-n', LIB.name, '--allow-failures'],
      fake: { failRequests: [{ method: 'GET', path: scriptsPath(ALPHA) }] },
    },
    {
      id: `${k} pull: a script by name in a realm that the tenant does not have and failures are allowed`,
      args: ['pull', k, 'nosuch', '-n', LIB.name, '--allow-failures'],
    },
    {
      id: `${k} pull: the scripts of the only realm cannot be read and failures are allowed`,
      args: ['pull', k, ALPHA, '--allow-failures'],
      fake: { failRequests: [{ method: 'GET', path: scriptsPath(ALPHA) }] },
    },
    // a pull by prefix reports what the library finds about the scripts whose name starts with the prefix, a refused one included,
    // and nothing about the others
    {
      id: `${k} pull: a prefix that a script with a refused name has`,
      args: ['pull', k, ALPHA, '-p', '..'],
      store: { [ALPHA]: [ZION, REFUSED_NAME] },
    },
    {
      id: `${k} pull: a prefix that a script with a refused id has`,
      args: ['pull', k, ALPHA, '-p', DECIDE.name],
      store: { [ALPHA]: [ZION, REFUSED_ID] },
    },
    {
      id: `${k} pull: a prefix that a script with a refused id has, and failures are allowed`,
      args: ['pull', k, ALPHA, '-p', DECIDE.name, '--allow-failures'],
      store: { [ALPHA]: [ZION, REFUSED_ID] },
    },
    {
      id: `${k} pull: a prefix, and two other scripts give one file`,
      args: ['pull', k, ALPHA, '-p', ZION.name],
      store: {
        [ALPHA]: [
          ZION,
          { ...DECIDE, name: 'Same', context: SOCIAL },
          { ...LIB, name: 'Same', context: SOCIAL },
        ],
      },
    },
    // what a selection takes exactly
    {
      id: `${k} pull: a script by name that is the start of the name of another script`,
      args: ['pull', k, ALPHA, '-n', 'Library'],
    },
    {
      id: `${k} pull: a script by id that is the start of the id of another script`,
      args: ['pull', k, ALPHA, '-i', LIB._id.slice(0, -1)],
    },
    {
      id: `${k} push: a script by name that is the start of the name of another script`,
      args: ['push', k, ALPHA, '-n', 'Library'],
      files: ALL_FILES,
      ...PUSH,
    },
    {
      id: `${k} pull: a script by name that holds a placeholder opener`,
      args: ['pull', k, ALPHA, '-n', PLACEHOLDER.name],
      store: { [ALPHA]: [PLACEHOLDER, DECIDE] },
    },
    {
      id: `${k} pull: a script by id, and its name holds a placeholder opener`,
      args: ['pull', k, ALPHA, '-i', PLACEHOLDER._id],
      store: { [ALPHA]: [PLACEHOLDER, DECIDE] },
    },
    {
      id: `${k} pull: a prefix that holds a placeholder opener`,
      args: ['pull', k, ALPHA, '-p', 'has ${X}'],
      store: { [ALPHA]: [PLACEHOLDER, DECIDE] },
    },
    // what a sentence prints of what it was given
    {
      id: `${k} push: a script by name, and a file that cannot be read has an escape character in its name`,
      args: ['push', k, ALPHA, '-n', LIB.name],
      files: {
        ...filesOf(ALPHA, [LIB, ZION]),
        'realms/alpha/scripts/scripts-config/bro\u001b[31mken.json':
          '{ not json\n',
      },
      ...PUSH,
    },
    {
      id: `${k} pull: a script by id that no script has, in a realm with a text direction control in its name`,
      args: ['pull', k, 'no\u202erealm', '-i', 'no-id'],
      fake: { realms: ['no\u202erealm'] },
      store: { 'no\u202erealm': [] },
    },
    {
      id: `${k} push: a folder of a realm has an escape character in its name and no folder of scripts, among others`,
      args: ['push', k],
      files: {
        ...filesOf(ALPHA, [ZION]),
        'realms/no\u001b[31mrealm/other/readme.txt': 'a file\n',
      },
      ...PUSH,
    },
    // the folders of `realms` that are no name of a realm (the library refuses each), and those that are
    {
      id: `${k} push: folders of realms that are no name of a realm and no folder of scripts, among others`,
      args: ['push', k],
      files: {
        ...filesOf(ALPHA, [ZION]),
        'realms/100%/other/readme.txt': 'a file\n',
        'realms/a?b/other/readme.txt': 'a file\n',
        'realms/a#b/other/readme.txt': 'a file\n',
        'realms/trail /other/readme.txt': 'a file\n',
        'realms/tab\there/other/readme.txt': 'a file\n',
      },
      ...PUSH,
    },
    {
      id: `${k} push: folders of realms that are names of realms and no folder of scripts, among others`,
      args: ['push', k],
      files: {
        ...filesOf(ALPHA, [ZION]),
        'realms/inner blank/other/readme.txt': 'a file\n',
        'realms/(copy)/other/readme.txt': 'a file\n',
        'realms/a;b/other/readme.txt': 'a file\n',
        'realms/_under/other/readme.txt': 'a file\n',
      },
      ...PUSH,
    }
  );
}

/** Every file under a folder, relative to it, with its content. */
function treeOf(root) {
  const result = {};
  const walk = (current) => {
    if (!fs.existsSync(current)) return;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isSymbolicLink()) result[path.relative(root, full)] = '<link>';
      else if (entry.isDirectory()) walk(full);
      else result[path.relative(root, full)] = fs.readFileSync(full, 'utf8');
    }
  };
  walk(root);
  return Object.fromEntries(Object.entries(result).sort());
}

/** Every folder under a folder that has nothing in it, relative to it. */
function emptyFoldersOf(root) {
  const result = [];
  const walk = (current) => {
    if (!fs.existsSync(current)) return;
    const entries = fs.readdirSync(current, { withFileTypes: true });
    if (entries.length === 0 && current !== root) {
      result.push(path.relative(root, current));
    }
    for (const entry of entries) {
      if (entry.isDirectory()) walk(path.join(current, entry.name));
    }
  };
  walk(root);
  return result.sort();
}

// ---------------------------------------------------------------------------------------------------------------------------
// named pulls and pushes next to what cannot be used (recorded before the pull and the push use the selector of the library)
// ---------------------------------------------------------------------------------------------------------------------------

/** Two scripts with one name in two contexts, one of which cannot be pulled: its context is no name of a folder. */
const oneNameOneRefused = {
  [ALPHA]: [
    { ...ZION, name: 'Twin' },
    { ...DECIDE, name: 'Twin', context: '..' },
    LIB,
  ],
};

/** Two scripts whose text files are one file: the one whose id sorts first keeps it. */
const oneFileTwoScripts = {
  [ALPHA]: [ZION, { ...ZION, _id: 'aaaaaaaa-0000-4000-8000-0000000000ff' }],
};

/** The files of two scripts and a configuration of a third one that holds no id. */
const withoutAnId = () => ({
  ...filesOf(ALPHA, [ZION, DECIDE]),
  'realms/alpha/scripts/scripts-config/noid.json': json({
    name: 'No Id',
    script: { file: referenceOf(ZION) },
  }),
});

add(
  {
    id: `${k} pull: a script by name that two scripts have, one of them refused`,
    args: ['pull', k, ALPHA, '-n', 'Twin'],
    store: oneNameOneRefused,
  },
  {
    id: `${k} pull: a script by name that two scripts have, one of them refused, and failures are allowed`,
    args: ['pull', k, ALPHA, '-n', 'Twin', '--allow-failures'],
    store: oneNameOneRefused,
  },
  {
    id: `${k} pull: a script by id that another script keeps the file of, and failures are allowed`,
    args: [
      'pull',
      k,
      ALPHA,
      '-i',
      'aaaaaaaa-0000-4000-8000-0000000000ff',
      '--allow-failures',
    ],
    store: oneFileTwoScripts,
  },
  {
    id: `${k} pull: a script by name that another script keeps the file of, and failures are allowed`,
    args: ['pull', k, ALPHA, '-n', 'Zion profile', '--allow-failures'],
    store: {
      [ALPHA]: [
        ZION,
        {
          ...ZION,
          _id: 'aaaaaaaa-0000-4000-8000-0000000000ff',
          name: 'Zion profile',
        },
      ],
    },
  },
  {
    id: `${k} pull: a script by name whose text is not a text, and failures are allowed`,
    args: ['pull', k, ALPHA, '-n', ZION.name, '--allow-failures'],
    store: { [ALPHA]: [{ ...ZION, text: undefined, script: 5 }, LIB] },
  },
  {
    id: `${k} pull: a script by name whose file cannot be written, and failures are allowed`,
    args: ['pull', k, ALPHA, '-n', LIB.name, '--allow-failures'],
    dirs: [configFile(ALPHA, LIB)],
  },
  {
    id: `${k} pull: scripts named like members of an object, one of them is named`,
    args: ['pull', k, ALPHA, '-n', '__proto__'],
    store: {
      [ALPHA]: [
        { ...ZION, name: '__proto__' },
        { ...DECIDE, name: 'constructor' },
      ],
    },
  },
  {
    id: `${k} pull: an id like a member of an object that no script has`,
    args: ['pull', k, ALPHA, '-i', 'toString'],
  },
  {
    id: `${k} push: a script by name, a file next to it holds no id`,
    args: ['push', k, ALPHA, '-n', ZION.name],
    files: withoutAnId(),
    ...PUSH,
  },
  {
    id: `${k} push: a script by name that no file holds, a file holds no id, and failures are allowed`,
    args: ['push', k, ALPHA, '-n', 'Nothing There', '--allow-failures'],
    files: withoutAnId(),
    ...PUSH,
  },
  {
    id: `${k} push: a script by name that no file holds, a file cannot be read, and failures are allowed`,
    args: ['push', k, ALPHA, '-n', 'Nothing There', '--allow-failures'],
    files: {
      ...filesOf(ALPHA, [ZION]),
      'realms/alpha/scripts/scripts-config/broken.json': '{ not json\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script by name, the reference of another script leaves the folder of the scripts`,
    args: ['push', k, ALPHA, '-n', ZION.name],
    files: {
      ...filesOf(ALPHA, [ZION, DECIDE], {
        extra: {
          [DECIDE.name]: { script: { file: '../../../outside/secret.js' } },
        },
      }),
      'realms/alpha/outside/secret.js': 'outside\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script by name whose reference leaves the folder of the scripts, and failures are allowed`,
    args: ['push', k, ALPHA, '-n', DECIDE.name, '--allow-failures'],
    files: {
      ...filesOf(ALPHA, [ZION, DECIDE], {
        extra: {
          [DECIDE.name]: { script: { file: '../../../outside/secret.js' } },
        },
      }),
      'realms/alpha/outside/secret.js': 'outside\n',
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script by name whose text is not there, and failures are allowed`,
    args: ['push', k, ALPHA, '-n', DECIDE.name, '--allow-failures'],
    files: {
      ...filesOf(ALPHA, [ZION]),
      [configFile(ALPHA, DECIDE)]: json(configOf(DECIDE)),
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script by name, two other files hold one id`,
    args: ['push', k, ALPHA, '-n', ZION.name],
    files: {
      ...filesOf(ALPHA, [ZION, DECIDE]),
      'realms/alpha/scripts/scripts-config/copy.json': json(configOf(DECIDE)),
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script by name whose id another file holds too`,
    args: ['push', k, ALPHA, '-n', DECIDE.name],
    files: {
      ...filesOf(ALPHA, [ZION, DECIDE]),
      'realms/alpha/scripts/scripts-config/copy.json': json({
        ...configOf(DECIDE),
        name: 'Copy',
      }),
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script by name that two files hold, one of them shares its id with a third`,
    args: ['push', k, ALPHA, '-n', 'Twin'],
    files: {
      'realms/alpha/scripts/scripts-config/one.json': json({
        ...configOf(ZION),
        name: 'Twin',
      }),
      'realms/alpha/scripts/scripts-config/two.json': json({
        ...configOf(DECIDE),
        name: 'Twin',
      }),
      'realms/alpha/scripts/scripts-config/three.json': json({
        ...configOf(DECIDE),
        name: 'Three',
      }),
      [textFile(ALPHA, ZION)]: ZION.text,
      [textFile(ALPHA, DECIDE)]: DECIDE.text,
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script by name that two files hold, one with an id that is a path`,
    args: ['push', k, ALPHA, '-n', 'Twin'],
    files: {
      'realms/alpha/scripts/scripts-config/one.json': json({
        ...configOf(ZION),
        name: 'Twin',
      }),
      'realms/alpha/scripts/scripts-config/two.json': json({
        ...configOf(DECIDE),
        name: 'Twin',
        _id: 'a/b',
      }),
      [textFile(ALPHA, ZION)]: ZION.text,
      [textFile(ALPHA, DECIDE)]: DECIDE.text,
    },
    ...PUSH,
  },
  {
    id: `${k} push: a script by name, the write is refused by the tenant, and failures are allowed`,
    args: ['push', k, ALPHA, '-n', DECIDE.name, '--allow-failures'],
    files: filesOf(ALPHA, [ZION, DECIDE]),
    fake: {
      failRequests: [{ method: 'PUT', path: scriptPath(ALPHA, DECIDE) }],
    },
    ...PUSH,
  },
  {
    id: `${k} push: scripts named like members of an object, one of them is named`,
    args: ['push', k, ALPHA, '-n', 'constructor'],
    files: {
      'realms/alpha/scripts/scripts-config/one.json': json({
        ...configOf(ZION),
        name: '__proto__',
      }),
      'realms/alpha/scripts/scripts-config/two.json': json({
        ...configOf(DECIDE),
        name: 'constructor',
      }),
      [textFile(ALPHA, ZION)]: ZION.text,
      [textFile(ALPHA, DECIDE)]: DECIDE.text,
    },
    ...PUSH,
  }
);

/**
 * The exit codes that two decisions bind, said apart from the snapshot, so that a snapshot that is recorded again cannot bend them:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0040-a-command-that-runs-many-operations-runs-them-all-then-fails-if-any-failed.md
 * (fail late: every item is tried and the command fails if any failed, unless `--allow-failures` is given), and
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0041-the-config-manager-plain-form-is-what-an-unattended-pipeline-needs.md
 * (what the command line names must exist: a script that was named and is nowhere, a named realm without scripts, a tree without
 * the folder of the realms, and a named script without one realm to look in fail whatever the option says; so does a pull that
 * cannot read the list of realms, or the realm that a named script is looked for in).
 */
const EXIT_CODES = {
  // forgiven by --allow-failures
  [`${k} pull: the scripts of one realm cannot be read`]: 1,
  [`${k} pull: the scripts of one realm cannot be read and failures are allowed`]: 0,
  [`${k} pull: every realm and --allow-failures`]: 0,
  [`${k} pull: the scripts of the only realm cannot be read and failures are allowed`]: 0,
  [`${k} pull: a prefix that a script with a refused id has, and failures are allowed`]: 0,
  [`${k} push: the tenant refuses the write of one script`]: 1,
  [`${k} push: the tenant refuses the write of one script and failures are allowed`]: 0,
  [`${k} push: a file that is not JSON next to a good one`]: 1,
  [`${k} push: a file that is not JSON next to a good one and failures are allowed`]: 0,
  [`${k} push: a file with a blank name`]: 1,
  [`${k} push: a file with a blank name and failures are allowed`]: 0,
  // not forgiven
  [`${k} pull: a script by name that two scripts have, one of them refused, and failures are allowed`]: 1,
  [`${k} pull: a script by name whose file cannot be written, and failures are allowed`]: 1,
  [`${k} pull: a script by id that another script keeps the file of, and failures are allowed`]: 1,
  [`${k} pull: a script by name that another script keeps the file of, and failures are allowed`]: 1,
  [`${k} pull: a script by name whose text is not a text, and failures are allowed`]: 1,
  [`${k} push: a script by name that no file holds, a file holds no id, and failures are allowed`]: 1,
  [`${k} push: a script by name that no file holds, a file cannot be read, and failures are allowed`]: 1,
  [`${k} push: a script by name whose reference leaves the folder of the scripts, and failures are allowed`]: 1,
  [`${k} push: a script by name whose text is not there, and failures are allowed`]: 1,
  [`${k} push: a script by name, the write is refused by the tenant, and failures are allowed`]: 1,
  [`${k} pull: a script by name that the realm does not have`]: 1,
  [`${k} pull: a script by name that the realm does not have and failures are allowed`]: 1,
  [`${k} pull: a script by id that the realm does not have`]: 1,
  [`${k} pull: a script by id that the realm does not have and failures are allowed`]: 1,
  [`${k} pull: a script by name without a realm that is named`]: 1,
  [`${k} pull: a script by id without a realm that is named`]: 1,
  [`${k} pull: a script by name without a realm that is named, and the realms cannot be listed`]: 1,
  [`${k} pull: the working directory is a file`]: 1,
  [`${k} pull: a script by id whose list cannot be read and failures are allowed`]: 1,
  [`${k} pull: the realms cannot be listed and failures are allowed`]: 1,
  [`${k} pull: a script by name whose list cannot be read and failures are allowed`]: 1,
  [`${k} pull: a script by name in a realm that the tenant does not have and failures are allowed`]: 1,
  [`${k} pull: a script by name that the realm does not have, and another script is refused by the pull`]: 1,
  [`${k} pull: a script by name that the realm does not have, and another script is refused by the pull, and failures are allowed`]: 1,
  [`${k} pull: a script by name that is refused by the pull and failures are allowed`]: 1,
  [`${k} pull: a script by id that is refused by the pull and failures are allowed`]: 1,
  [`${k} pull: a script by name that a sub-realm does not have`]: 1,
  [`${k} pull: a script by name that is the start of the name of another script`]: 1,
  [`${k} pull: a script by id that is the start of the id of another script`]: 1,
  [`${k} pull: a prefix that a script with a refused name has`]: 1,
  [`${k} pull: a prefix that a script with a refused id has`]: 1,
  [`${k} push: a script by name that a sub-realm does not have`]: 1,
  [`${k} push: a sub-realm that has no folder`]: 1,
  [`${k} push: a sub-realm that has no folder and failures are allowed`]: 1,
  [`${k} push: a script by name in a sub-realm that has no folder`]: 1,
  [`${k} push: a script by name that is the start of the name of another script`]: 1,
  [`${k} push: a script by name that the realm does not have`]: 1,
  [`${k} push: a script by name that the realm does not have and failures are allowed`]: 1,
  [`${k} push: a script by id that the realm does not have`]: 1,
  [`${k} push: a script by id that the realm does not have and failures are allowed`]: 1,
  [`${k} push: a script by name without a realm that is named`]: 1,
  [`${k} push: a script by id without a realm that is named`]: 1,
  [`${k} push: one realm that has no folder`]: 1,
  [`${k} push: one realm that has no folder and failures are allowed`]: 1,
  [`${k} push: the folder of the realms is missing`]: 1,
  [`${k} push: the folder of the realms is missing and failures are allowed`]: 1,
  // a file next to the folder of a realm is no realm
  [`${k} push: a script by name, and the folder of the realms holds a file next to the folder of the realm`]: 0,
  // a realm folder without scripts is a warning when no realm is named
  [`${k} push: a realm that has a folder but no folder of scripts, among others`]: 0,
};

suite(
  'the scripts of config pull and config push against a fake tenant',
  () => {
    let home;
    let work;
    let fakeAm;

    beforeAll(() => {
      ensureFrodoArtifact();
    });

    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-scripts-home-'));
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-scripts-work-'));
    });

    afterEach(() => {
      fakeAm?.stop();
      fakeAm = undefined;
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(work, { recursive: true, force: true });
    });

    /** Runs one scenario and answers what it did, in a form that does not depend on the machine. */
    async function run(scenario) {
      const record = path.join(home, 'requests.jsonl');
      const forgeops = scenario.deploy === 'forgeops';
      fakeAm = await startFakeAm({
        journey: forgeops ? 'password' : 'service-account',
        ...(forgeops ? { logApiKeys: [] } : {}),
        recordPath: record,
        realms: forgeops ? ['/', ...REALMS] : REALMS,
        scriptStore: scenario.store ?? TENANT,
        ...(scenario.fake ?? {}),
      });
      for (const [file, text] of Object.entries(scenario.files ?? {})) {
        fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
        fs.writeFileSync(path.join(work, file), text);
      }
      for (const dir of scenario.dirs ?? []) {
        fs.mkdirSync(path.join(work, dir), { recursive: true });
      }
      for (const [file, text] of Object.entries(scenario.outside ?? {})) {
        fs.mkdirSync(path.dirname(path.join(home, file)), { recursive: true });
        fs.writeFileSync(path.join(home, file), text);
      }
      for (const [link, target] of Object.entries(scenario.links ?? {})) {
        fs.mkdirSync(path.dirname(path.join(work, link)), { recursive: true });
        fs.symlinkSync(path.join(home, target), path.join(work, link));
      }
      for (const [file, mode] of Object.entries(scenario.chmod ?? {})) {
        fs.chmodSync(path.join(work, file), mode);
      }
      const before = treeOf(work);
      const foldersBefore = emptyFoldersOf(work);
      const host = `http://127.0.0.1:${fakeAm.port}/am`;
      const args = [
        'config',
        scenario.args[0],
        scenario.args[1],
        host,
        ...(forgeops ? ['-m', 'forgeops'] : ['--type', 'cloud']),
        ...scenario.args.slice(2),
      ];
      const result = await new Promise((resolve, reject) => {
        const child = cp.spawn(binaryPath, args, {
          cwd: work,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            FRODO_REALM: '',
            FRODO_TEST: forgeops ? '' : '1',
            FRODO_NO_CACHE: 'true',
            FRODO_NO_PROMPT: '1',
            FRODO_NO_UPDATE_CHECK: '1',
            ...(forgeops
              ? { FRODO_USERNAME: 'admin', FRODO_PASSWORD: 'secret' }
              : {}),
            FRODO_SA_ID: 'test-account',
            FRODO_SA_JWK: serviceAccountJwk,
            NODE_OPTIONS: '',
            NO_COLOR: '1',
            ...scenario.env,
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => (stdout += chunk));
        child.stderr.on('data', (chunk) => (stderr += chunk));
        child.once('error', reject);
        child.once('close', (code) => resolve({ code, stdout, stderr }));
      });
      const sent = readRequests(record)
        .filter(({ url }) => !LOGIN.test(url))
        .map(({ method, url, body }) => ({
          line: `${method} ${decodeURIComponent(url).replace(/^.*\/(json|openidm)\//, '/$1/')}${
            body
              ? ` #${createHash('sha256').update(body).digest('hex').slice(0, 10)}`
              : ''
          }`,
          body: body ? JSON.parse(body) : undefined,
        }));
      if (scenario.unordered) sent.sort((a, b) => a.line.localeCompare(b.line));
      const after = treeOf(work);
      const emptyFolders = emptyFoldersOf(work).filter(
        (folder) => !foldersBefore.includes(folder)
      );
      // what the run wrote or changed, not what the scenario put there
      const files = Object.fromEntries(
        Object.entries(after).filter(([file, text]) => before[file] !== text)
      );
      const scrub = (text) =>
        text
          .split(fs.realpathSync(work))
          .join('<work>')
          .split(work)
          .join('<work>')
          .split(String(fakeAm.port))
          .join('<port>')
          .split(fs.realpathSync(os.tmpdir()))
          .join('<tmp>')
          .split(os.tmpdir())
          .join('<tmp>');
      // the spinner draws its first frame at once and the next one every 80 ms, so a slow machine prints more frames of the same
      // line: only the frames that redraw a line (they start with the erase sequence) are left out, the first frame stays
      const SPINNER_REDRAW =
        /^\u001b\[2K\u001b\[1A\u001b\[2K\u001b\[G[\u25dc\u25e0\u25dd\u25de\u25e1\u25df] /;
      const lines = (text) =>
        scrub(text)
          .split('\n')
          .filter(
            (line) =>
              !SPINNER_REDRAW.test(line) &&
              !/^$|ExperimentalWarning|trace-warnings|^Connected to|^Running frodo|^Logging in|^Warning:.*API version/.test(
                line
              )
          )
          .join('\n');
      return {
        code: result.code,
        requests: sent.map(({ line }) => line),
        bodies: sent
          .filter(({ body }) => body !== undefined)
          .map(({ line, body }) => ({ [line]: body })),
        files,
        emptyFolders,
        untouched: Object.keys(before).filter(
          (file) => after[file] === before[file]
        ),
        // what a run left of the files that a scenario put next to the working directory
        ...(scenario.outside
          ? {
              outside: Object.fromEntries(
                Object.keys(scenario.outside).map((file) => [
                  file,
                  fs.readFileSync(path.join(home, file), 'utf8'),
                ])
              ),
            }
          : {}),
        stdout: lines(result.stdout),
        stderr: lines(result.stderr),
      };
    }

    it('has one scenario per title', () => {
      const titles = SCENARIOS.map(({ id }) => id);
      expect(new Set(titles).size).toBe(titles.length);
    });

    it('names only scenarios that exist in the table of the exit codes', () => {
      const titles = new Set(SCENARIOS.map(({ id }) => id));
      expect(Object.keys(EXIT_CODES).filter((id) => !titles.has(id))).toEqual(
        []
      );
    });

    it.each(SCENARIOS.map((scenario) => [scenario.id, scenario]))(
      '%s',
      async (_title, scenario) => {
        const done = await run(scenario);
        expect({
          code: done.code,
          requests: done.requests,
          bodies: done.bodies,
          written: done.files,
          emptyFolders: done.emptyFolders,
          untouched: done.untouched,
          ...(done.outside ? { outside: done.outside } : {}),
        }).toMatchSnapshot('what the tenant and the tree saw');
        expect({ stdout: done.stdout, stderr: done.stderr }).toMatchSnapshot(
          'what the command printed'
        );
        // what the snapshot cannot be bent to say: the exit code of a rule that a decision binds
        if (_title in EXIT_CODES) expect(done.code).toBe(EXIT_CODES[_title]);
        // what the snapshot cannot be bent to say: no sentence says the opposite of the exit code
        if (done.stderr.includes('The exit code stays 0')) {
          expect(done.code).toBe(0);
        }
        // what the snapshot cannot be bent to say: a request that is never sent
        for (const pattern of scenario.never ?? []) {
          expect(
            done.requests.filter((line) => new RegExp(pattern).test(line))
          ).toEqual([]);
        }
      },
      TIMEOUT
    );
  }
);
