import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { readRequests } from '../utils/FakeAmLog.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * What an import of a folder of files (`import -A`) does with a link in that folder, with the REAL CLI of this checkout
 * against a fake AM: a link to a file of the folder is read as the file is, and one that leads out of the folder is not
 * read, is named, and nothing of it is sent. The files hold no JSON, so a command that reads one says so. No tenant,
 * no secrets, no terminal. Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;
const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../..'
);
const NOT_JSON = 'not-json';
const LEADS_OUT = 'leads out of the folder of the file set';

const jwk = JSON.stringify(
  generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
    format: 'jwk',
  })
);

/**
 * How a command signs in: to a Cloud tenant as a service account or as a user,
 * or to a classic deployment as a user.
 */
const SIGN_INS = {
  cloud: { type: 'cloud', user: false },
  'cloud user': { type: 'cloud', user: true },
  classic: { type: 'classic', user: true },
};

/** The commands that take no realm argument. */
const NO_REALM = ['admin federation import'];

/** What the fake tenant has to hold for a command to get as far as its files. */
const HELD = {
  // the token of a user on a Cloud tenant is answered by a fake that serves log API keys
  'admin federation import': { logApiKeys: [] },
  'iga event import': { igaWorkflows: [] },
  'iga scope import': { igaWorkflows: [] },
  'iga workflow import': { igaWorkflows: [] },
  'oauth cimd import': { oauthCimdProfiles: [] },
};

/** Each command that imports a folder of files, how it signs in and the file that it reads. */
const COMMANDS = [
  ['admin federation import', 'cloud user', 'x.admin.federation.json'],
  ['agent import', 'classic', 'x.agent.json'],
  ['agent gateway import', 'cloud', 'x.agent.json'],
  ['agent java import', 'cloud', 'x.agent.json'],
  ['agent web import', 'cloud', 'x.agent.json'],
  ['aiagent import', 'cloud', 'x.ai.agent.json'],
  ['app import', 'cloud', 'x.application.json'],
  ['authz policy import', 'cloud', 'x.policy.authz.json'],
  ['authz set import', 'cloud', 'x.policyset.authz.json'],
  ['authz type import', 'cloud', 'x.resourcetype.authz.json'],
  ['connector import', 'cloud', 'x.connector.idm.json'],
  ['email template import', 'cloud', 'x.template.email.json'],
  ['esv secret import', 'cloud', 'x.secret.json'],
  ['esv variable import', 'cloud', 'x.variable.json'],
  ['idm import', 'cloud', 'x.idm.json'],
  ['idm remote-proxy import', 'cloud', 'x.remoteproxy.idm.json'],
  ['idp import', 'cloud', 'x.idp.json'],
  ['iga event import', 'cloud', 'x.event.json'],
  ['iga scope import', 'cloud', 'x.scope.json'],
  ['iga workflow import', 'cloud', 'x.workflow.json'],
  ['journey import', 'cloud', 'x.journey.json'],
  ['mapping import', 'cloud', 'x.mapping.json'],
  ['node import', 'cloud', 'x.nodetypes.json'],
  ['oauth cimd import', 'cloud', 'x.oauth2.cimd.json'],
  ['oauth client import', 'cloud', 'x.oauth2.app.json'],
  ['oauth issuer import', 'cloud', 'x.oauth2.issuer.json'],
  ['oauth publisher import', 'cloud', 'x.oauth2.publisher.json'],
  ['realm import', 'classic', 'x.realm.json'],
  ['role import', 'cloud', 'x.internalrole.json'],
  ['saml cot import', 'cloud', 'x.cot.saml.json'],
  ['saml import', 'cloud', 'x.saml.json'],
  ['script import', 'cloud', 'x.script.json'],
  ['secretstore import', 'classic', 'x.secretstore.json'],
  ['server import', 'classic', 'x.server.json'],
  ['service import', 'cloud', 'x.service.json'],
  ['theme import', 'cloud', 'x.theme.json'],
];

const isLogin = ({ url }) =>
  /authenticate|oauth2\/|serverinfo|sessions|environment\/scopes|_action=logout/.test(
    url
  );

suite('a link in the folder of an import', () => {
  let base;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    base = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-import-links-'))
    );
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(base, { recursive: true, force: true });
  });

  /**
   * Makes a folder with one file, as a file or as a link, and imports it.
   * @param {'file' | 'inside' | 'out'} kind what stands in the folder at the path of the file
   * @param {string} command the command
   * @param {keyof typeof SIGN_INS} signIn how the command signs in
   * @param {string} name the path of the file in the folder
   * @param {string} [linked] the part of the path that is the link. Default: the file
   */
  async function run(kind, command, signIn, name, linked = name) {
    const work = path.join(base, kind, 'work');
    const home = path.join(base, kind, 'home');
    const outside = path.join(base, kind, 'outside');
    for (const folder of [work, home, outside]) {
      fs.mkdirSync(folder, { recursive: true });
    }
    fs.mkdirSync(path.dirname(path.join(work, name)), { recursive: true });
    fs.writeFileSync(path.join(work, name), NOT_JSON);
    if (kind !== 'file') {
      const target = path.join(work, linked);
      // inside: the file or folder is kept under a name that no import reads
      const moved =
        kind === 'out'
          ? path.join(outside, path.basename(linked))
          : path.join(work, '.kept', 'target');
      fs.mkdirSync(path.dirname(moved), { recursive: true });
      fs.renameSync(target, moved);
      fs.symlinkSync(path.relative(path.dirname(target), moved), target);
    }
    const record = path.join(home, 'requests.jsonl');
    const { type, user } = SIGN_INS[signIn];
    fakeAm = await startFakeAm({
      journey: user ? 'password' : 'service-account',
      recordPath: record,
      acceptWrites: true,
      emptyCollections: true,
      realms: ['alpha'],
      ...HELD[command],
    });
    const args = [
      ...command.split(' '),
      '-A',
      '-D',
      work,
      '-m',
      type,
      `http://127.0.0.1:${fakeAm.port}/am`,
      ...(NO_REALM.includes(command) ? [] : ['alpha']),
      ...(user ? ['someone', 'made-up-password'] : []),
    ];
    const result = await new Promise((resolve, reject) => {
      const child = cp.spawn(binaryPath, args, {
        cwd: base,
        env: {
          ...Object.fromEntries(
            Object.entries(process.env).filter(
              ([variable]) => !variable.startsWith('FRODO_')
            )
          ),
          HOME: home,
          USERPROFILE: home,
          FRODO_NO_CACHE: 'true',
          FRODO_NO_PROMPT: '1',
          FRODO_NO_UPDATE_CHECK: '1',
          ...(!user && { FRODO_SA_ID: 'made-up', FRODO_SA_JWK: jwk }),
          NODE_OPTIONS: '',
          NO_COLOR: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let output = '';
      child.stdout.on('data', (chunk) => (output += chunk));
      child.stderr.on('data', (chunk) => (output += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, output }));
    });
    fakeAm.stop();
    fakeAm = undefined;
    const writes = readRequests(record).filter(
      (request) =>
        ['PUT', 'PATCH', 'DELETE', 'POST'].includes(request.method) &&
        !isLogin(request) &&
        // the lists of types are read with a POST
        !/_action=(nextdescendents|getAllTypes)/.test(request.url)
    );
    return { ...result, writes };
  }

  test('every command with --all-separate is a row', () => {
    const commands = [];
    const walk = (folder) => {
      for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
        const next = path.join(folder, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== '_template') walk(next);
          continue;
        }
        if (!entry.name.endsWith('-import.ts')) continue;
        const source = fs.readFileSync(next, 'utf8');
        if (!source.includes('allSeparate')) continue;
        commands.push(/'frodo ([a-z0-9 -]+)'/.exec(source)[1]);
      }
    };
    walk(path.join(root, 'src/cli'));
    // the whole configuration is in ConfigPushLinksFakeTenant.test.js
    expect(commands.filter((name) => name !== 'config import').sort()).toEqual(
      COMMANDS.map(([name]) => name).sort()
    );
  });

  test.each(COMMANDS)(
    '%s: a link to a file of the folder is read, one that leads out is not',
    async (command, signIn, name) => {
      const plain = await run('file', command, signIn, name);
      expect(plain.output).toContain('JSON');

      const inside = await run('inside', command, signIn, name);
      expect(inside.output).not.toContain(LEADS_OUT);
      expect(inside.output).toContain('JSON');
      expect(inside.code).toBe(plain.code);

      const out = await run('out', command, signIn, name);
      expect(out.output).toContain(`The link '${name}' ${LEADS_OUT}.`);
      expect(out.writes).toEqual([]);
      expect(out.code).toBe(1);
    },
    TIMEOUT
  );

  test(
    'theme import: a folder of a theme that leads out is not read',
    async () => {
      const file = 'zion/x.theme.json';
      const inside = await run('inside', 'theme import', 'cloud', file, 'zion');
      expect(inside.output).not.toContain(LEADS_OUT);

      const out = await run('out', 'theme import', 'cloud', file, 'zion');
      expect(out.output).toContain(`The link 'zion' ${LEADS_OUT}.`);
      expect(out.writes).toEqual([]);
      expect(out.code).toBe(1);
    },
    TIMEOUT
  );

  test.each([
    ['idm import', 'cloud', 'config/x.idm.json'],
    ['mapping import', 'cloud', 'sync/x.mapping.json'],
    ['server import', 'classic', 'servers/x.server.json'],
  ])(
    '%s reads the whole folder: a folder below it that leads out is not read',
    async (command, signIn, file) => {
      const out = await run('out', command, signIn, file, path.dirname(file));
      expect(out.output).toContain(
        `The link '${path.dirname(file)}' ${LEADS_OUT}.`
      );
      expect(out.writes).toEqual([]);
      expect(out.code).toBe(1);
    },
    TIMEOUT
  );
});
