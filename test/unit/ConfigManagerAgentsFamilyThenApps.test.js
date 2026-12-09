import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';
import { startFakeAm } from '../utils/StartFakeAm.js';

const require = createRequire(import.meta.url);
const {
  binaryPath,
  ensureFrodoArtifact,
} = require('../e2e/utils/FrodoBinary.cjs');

/**
 * What a pull of the agents family leaves in a fresh working folder, seen by the pull that comes after it:
 * `config pull <command> alpha`, then `config pull apps alpha` in the same folder, as the real CLI of this
 * checkout against a fake tenant (test/utils/FakeAm.mjs, in a separate process) that is a Cloud tenant, because
 * applications exist only there. A pull leaves the empty folder of a type that the realm offers and holds no object
 * of; that folder must not make the tree a tree in the old layout, because it holds no application object, and a
 * folder of a type that has a command of its own does not either when it holds files. The folder of the OAuth2
 * clients, which an application can own, and the files of the other agent types still do, as they did before the
 * commands moved onto the library's file-set functions. No tenant, no secret (the key material is made up), no
 * terminal; a temporary HOME and working directory keep it away from real profiles and files.
 *
 * Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

/**
 * The agent types of a Cloud realm: the ones that have a command of their own, the other types of the agents commands
 * (a Cloud tenant does not offer SoapSTSAgent) and the OAuth2 clients, in the order that the folders are listed.
 */
const COMMAND_TYPES = [
  'CIMDProfile',
  'TrustedJwtIssuer',
  'SoftwarePublisher',
  'AIAgent',
];
const FAMILY_TYPES = [
  '2.2_Agent',
  'IdentityGatewayAgent',
  'J2EEAgent',
  'OAuth2Thing',
  'RemoteConsentAgent',
  'SharedAgent',
  'WebAgent',
];
const CLIENT_TYPE = 'OAuth2Client';

const type = (id) => ({ _id: id, name: id, collection: true });
const object = (id, agentType) => ({
  _id: id,
  _type: type(agentType),
  description: `the object ${id}`,
});

/** A realm that offers every type and holds nothing of any. */
const emptyRealm = () => ({
  alpha: Object.fromEntries(
    [...COMMAND_TYPES, ...FAMILY_TYPES, CLIENT_TYPE].map((t) => [t, []])
  ),
});

/** A realm that holds one object of every type. */
const fullRealm = () => ({
  alpha: Object.fromEntries(
    [...COMMAND_TYPES, ...FAMILY_TYPES, CLIENT_TYPE].map((t) => [
      t,
      [object(`${t}-one`, t)],
    ])
  ),
});

const AGENTS = 'realms/alpha/realm-config/agents/';

/** Every folder under a folder that has nothing in it, relative to it. */
function emptyFoldersOf(root) {
  const result = [];
  const walk = (current) => {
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

suite('a pull of the agents family, then a pull of applications', () => {
  let home;
  let work;
  let fakeAm;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-then-apps-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-then-apps-work-'));
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  });

  /** Runs `frodo config <args>` against the fake in the working folder and answers its exit code and output. */
  function frodo(args) {
    const host = `http://127.0.0.1:${fakeAm.port}/am`;
    return new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        ['config', args[0], args[1], host, ...args.slice(2), '--type', 'cloud'],
        {
          cwd: work,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            FRODO_USERNAME: 'someone',
            FRODO_PASSWORD: 'secret',
            FRODO_TEST: '1',
            FRODO_NO_CACHE: 'true',
            FRODO_NO_PROMPT: '1',
            FRODO_NO_UPDATE_CHECK: '1',
            FRODO_SA_ID: 'test-account',
            FRODO_SA_JWK: serviceAccountJwk,
            NODE_OPTIONS: '',
            NO_COLOR: '1',
          },
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      let output = '';
      child.stdout.on('data', (chunk) => (output += chunk));
      child.stderr.on('data', (chunk) => (output += chunk));
      child.once('error', reject);
      child.once('close', (code) => resolve({ code, output }));
    });
  }

  /** The pull of a command and, in the same folder, the pull of applications. */
  async function pullThenApps(command, world) {
    fakeAm = await startFakeAm({
      journey: 'service-account',
      recordPath: path.join(home, 'requests.jsonl'),
      realms: ['alpha', 'bravo'],
      agents: world(),
      managedObjects: { alpha_application: [] },
    });
    const first = await frodo(['pull', command, 'alpha']);
    const left = emptyFoldersOf(work)
      .filter((folder) => folder.startsWith(AGENTS))
      .map((folder) => folder.slice(AGENTS.length));
    const second = await frodo(['pull', 'apps', 'alpha']);
    return {
      first: first.code,
      left,
      second: second.code,
      said: second.output,
    };
  }

  const COMMANDS_OF_THEIR_OWN = [
    ['oauth-cimd-profiles', 'CIMDProfile'],
    ['oauth-issuers', 'TrustedJwtIssuer'],
    ['oauth-software-publishers', 'SoftwarePublisher'],
    ['aiagents', 'AIAgent'],
  ];

  describe('in a realm that offers every type and holds nothing', () => {
    it.each(COMMANDS_OF_THEIR_OWN)(
      '%s leaves the empty folder of its type, and the pull of applications still runs',
      async (command, agentType) => {
        const done = await pullThenApps(command, emptyRealm);
        expect(done.first).toBe(0);
        expect(done.left).toEqual([agentType]);
        expect(done.second).toBe(0);
        expect(done.said).toContain('No applications found.');
      },
      TIMEOUT
    );

    it.each(['agents', 'oauth2-agents'])(
      '%s leaves the empty folder of every agent type that it handles, and the pull of applications still runs',
      async (command) => {
        const done = await pullThenApps(command, emptyRealm);
        expect(done.first).toBe(0);
        expect(done.left).toEqual(FAMILY_TYPES);
        expect(done.second).toBe(0);
        expect(done.said).toContain('No applications found.');
      },
      TIMEOUT
    );

    it(
      'oauth-clients leaves no folder, and the pull of applications runs',
      async () => {
        const done = await pullThenApps('oauth-clients', emptyRealm);
        expect(done.first).toBe(0);
        expect(done.left).toEqual([]);
        expect(done.second).toBe(0);
        expect(done.said).toContain('No applications found.');
      },
      TIMEOUT
    );
  });

  describe('in a realm that holds one object of every type', () => {
    it.each(COMMANDS_OF_THEIR_OWN)(
      '%s writes its files, which say nothing about the layout of applications, so the pull of applications runs',
      async (command) => {
        const done = await pullThenApps(command, fullRealm);
        expect(done.first).toBe(0);
        expect(done.second).toBe(0);
        expect(done.said).toContain('No applications found.');
      },
      TIMEOUT
    );

    it.each(['agents', 'oauth2-agents', 'oauth-clients'])(
      '%s writes files of types that an application can own or that counted before, so the pull of applications refuses the tree',
      async (command) => {
        const done = await pullThenApps(command, fullRealm);
        expect(done.first).toBe(0);
        expect(done.second).toBe(1);
        expect(done.said).toContain('Applications cannot be pulled.');
      },
      TIMEOUT
    );
  });
});
