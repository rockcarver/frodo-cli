import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * A realm with slashes around it (`/alpha`, `alpha/`), typed or from FRODO_REALM, is the realm `alpha`: the CLI takes the
 * slashes off once, where it reads the realm. Without that the text goes as it is into the key of the tenant-wide theme
 * document and into file names and request paths: `config push themes /alpha` wrote the themes under a new key `/alpha`
 * with exit code 0, and `config pull themes /alpha` wrote no file.
 *
 * Each command runs with `alpha` and with another spelling against a fresh fake tenant, as the real CLI of this checkout. What
 * the two runs did must be the same: the exit code, the requests with their bodies, the files and the printed lines. No tenant,
 * and every value that looks like a secret is made up. Skipped on Windows: the CLI binary shim is a shell script.
 */

const TIMEOUT = 240000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

/** The requests that are the login and not the command. */
const LOGIN =
  /\/json\/serverinfo\/|\/oauth2\/access_token|\/oauth2\/authorize|\/environment\/scopes\/|\/openidm\/managed\/svcacct\/|\/authenticate|\/sessions|_action=logout|\/json\/realms\?/;

const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

const theme = (id, name) => ({
  _id: id,
  name,
  isDefault: false,
  linkedTrees: [],
  primaryColor: '#324054',
});

/** What the tenant holds. */
const tenant = () => ({
  realms: ['alpha', 'bravo'],
  acceptWrites: true,
  oauthIssuers: ['zion-issuer'],
  idmEntities: {
    'ui/themerealm': {
      _id: 'ui/themerealm',
      realm: {
        alpha: [theme('zion-id', 'Zion')],
        bravo: [theme('neo-id', 'Neo')],
      },
    },
    'fieldPolicy/alpha_user': {
      _id: 'fieldPolicy/alpha_user',
      resourceCollection: 'managed/alpha_user',
    },
    alphaOrgPrivileges: { _id: 'alphaOrgPrivileges', privileges: [] },
    privilegeAssignments: { _id: 'privilegeAssignments', privileges: [] },
  },
});

/** A tree with a theme and a password policy of the realm alpha. */
const TREE = {
  'realms/alpha/themes/Matrix/Matrix.json': json(theme('matrix-id', 'Matrix')),
  'realms/alpha/password-policy/alpha_user-password-policy.json': json({
    _id: 'fieldPolicy/alpha_user',
    resourceCollection: 'managed/alpha_user',
  }),
};

/** Every file under a folder, relative to it, with its content. */
function treeOf(root, current = root, result = {}) {
  for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
    const full = path.join(current, entry.name);
    if (entry.isDirectory()) treeOf(root, full, result);
    else {
      result[path.relative(root, full).split(path.sep).join('/')] =
        fs.readFileSync(full, 'utf8');
    }
  }
  return result;
}

/**
 * Runs one command against a fresh fake tenant and answers what it did, in a form that does not depend on the run.
 * @param {string[]} words the command words after `frodo`
 * @param {string[]} rest what follows the host: the realm and the options
 * @param {{ files?: Record<string, string>, env?: Record<string, string> }} [options] files of the working directory, and environment variables
 */
async function run(words, rest, { files = {}, env = {} } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-slash-home-'));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-slash-work-'));
  const record = path.join(home, 'requests.jsonl');
  const fakeAm = await startFakeAm({
    journey: 'service-account',
    recordPath: record,
    ...tenant(),
  });
  try {
    for (const [file, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
      fs.writeFileSync(path.join(work, file), text);
    }
    const environment = {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      FRODO_REALM: '',
      FRODO_TEST: '1',
      FRODO_NO_CACHE: 'true',
      FRODO_NO_PROMPT: '1',
      FRODO_NO_UPDATE_CHECK: '1',
      FRODO_SA_ID: 'test-account',
      FRODO_SA_JWK: serviceAccountJwk,
      NODE_OPTIONS: '',
      NO_COLOR: '1',
      ...env,
    };
    delete environment.FORCE_COLOR;
    const result = await new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        [
          ...words,
          `http://127.0.0.1:${fakeAm.port}/am`,
          '--type',
          'cloud',
          ...rest,
        ],
        { cwd: work, env: environment, stdio: ['ignore', 'pipe', 'pipe'] }
      );
      let output = '';
      child.stdout.on('data', (chunk) => (output += chunk));
      child.stderr.on('data', (chunk) => (output += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, output }));
    });
    return {
      code: result.code,
      requests: readRequests(record)
        .filter(({ url }) => !LOGIN.test(url))
        .map(({ method, url, body }) => ({
          method,
          url: decodeURIComponent(url),
          body,
        }))
        // some commands send requests together, in no order
        .sort((a, b) =>
          `${a.method} ${a.url} ${a.body}`.localeCompare(
            `${b.method} ${b.url} ${b.body}`
          )
        ),
      files: treeOf(work),
      output: result.output
        .split(fs.realpathSync(work))
        .join('<work>')
        .split(work)
        .join('<work>')
        .split(String(fakeAm.port))
        .join('<port>')
        .split('\n')
        .filter((line) => !/ExperimentalWarning|trace-warnings/.test(line))
        .sort(),
    };
  } finally {
    fakeAm.stop();
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  }
}

/** The theme document that a run wrote last, or undefined when it wrote none. */
const writtenThemes = (done) =>
  done.requests
    .filter(
      ({ method, url }) =>
        method === 'PUT' && url.endsWith('/openidm/config/ui/themerealm')
    )
    .map(({ body }) => JSON.parse(body).realm)
    .at(-1);

const suite = process.platform === 'win32' ? describe.skip : describe;

suite('a realm with slashes around it is that realm', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-slash-files-'));
  const overrides = json({
    alpha: [{ id: 'zion-issuer', overrides: { issuer: '${ZION_ISSUER}' } }],
  });
  const themeFile = path.join(home, 'oracle.theme.json');

  beforeAll(() => {
    ensureFrodoArtifact();
    fs.writeFileSync(
      themeFile,
      json({ theme: { 'oracle-id': theme('oracle-id', 'Oracle') } })
    );
  });

  afterAll(() => {
    fs.rmSync(home, { recursive: true, force: true });
  });

  it(
    'config push themes /alpha writes the themes of the realm alpha, never under a key /alpha',
    async () => {
      const done = await run(['config', 'push', 'themes'], ['/alpha'], {
        files: TREE,
      });

      expect(done.code).toBe(0);
      expect(Object.keys(writtenThemes(done))).toEqual(['alpha', 'bravo']);
      expect(writtenThemes(done).alpha.map(({ name }) => name)).toEqual([
        'Zion',
        'Matrix',
      ]);
    },
    TIMEOUT
  );

  it(
    'config pull themes /alpha writes the themes of the realm alpha',
    async () => {
      const done = await run(['config', 'pull', 'themes'], ['/alpha']);

      expect(done.code).toBe(0);
      expect(Object.keys(done.files)).toEqual([
        'realms/alpha/themes/Zion/Zion.json',
      ]);
    },
    TIMEOUT
  );

  it.each([
    ['config pull themes', ['config', 'pull', 'themes'], [], {}],
    ['config push themes', ['config', 'push', 'themes'], [], { files: TREE }],
    [
      'config push all-static',
      ['config', 'push', 'all-static'],
      [],
      { files: TREE },
    ],
    [
      'config pull password-policy',
      ['config', 'pull', 'password-policy'],
      [],
      {},
    ],
    [
      'config push password-policy',
      ['config', 'push', 'password-policy'],
      [],
      { files: TREE },
    ],
    [
      'config pull org-privileges',
      ['config', 'pull', 'org-privileges'],
      [],
      {},
    ],
    [
      'config pull oauth-issuers with a configuration file',
      ['config', 'pull', 'oauth-issuers'],
      ['--config-file', 'overrides.json'],
      { files: { 'overrides.json': overrides } },
    ],
    ['theme list', ['theme', 'list'], [], {}],
    ['theme import', ['theme', 'import'], ['-f', themeFile], {}],
  ])(
    '%s does for /alpha what it does for alpha',
    async (_title, words, options, setup) => {
      const plain = await run(words, ['alpha', ...options], setup);
      const slashed = await run(words, ['/alpha', ...options], setup);

      expect(plain.code).toBe(0);
      expect(plain.requests.length).toBeGreaterThan(0);
      expect(slashed).toEqual(plain);
    },
    TIMEOUT
  );

  it.each([
    ['alpha/', ['alpha/'], {}],
    ['/alpha/', ['/alpha/'], {}],
    ['FRODO_REALM=/alpha', [], { FRODO_REALM: '/alpha' }],
    ['FRODO_REALM=alpha/', [], { FRODO_REALM: 'alpha/' }],
  ])(
    'config push themes does for %s what it does for alpha',
    async (_title, realm, env) => {
      const plain = await run(['config', 'push', 'themes'], ['alpha'], {
        files: TREE,
      });
      const other = await run(['config', 'push', 'themes'], realm, {
        files: TREE,
        env,
      });

      expect(plain.code).toBe(0);
      expect(other).toEqual(plain);
    },
    TIMEOUT
  );
});
