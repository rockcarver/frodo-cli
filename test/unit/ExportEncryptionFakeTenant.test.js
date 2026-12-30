/**
 * The export files that the command line writes from a read, and not through an `export*` function of the library, hold
 * no secret in the clear (core record 0033, secrets are never exported in the clear): `agent export -A`,
 * `service export -A` and the exports of `idm schema object` and `property`. The REAL CLI of this checkout runs against a
 * fake tenant (test/utils/FakeAm.mjs) with an export key of its own, and an import of such a file sends the secret again.
 *
 * No tenant and no master key: the run gets a temporary HOME and a path for the master key file, which has to stay empty.
 * Skipped on Windows: the CLI binary shim is a shell script.
 */
import cp from 'child_process';
import { generateKeyPairSync, randomBytes } from 'crypto';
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

const suite = process.platform === 'win32' ? describe.skip : describe;
const TIMEOUT = 120000;

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));
// a private key in the source of a script, made when the test process starts
const PEM = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  .privateKey.export({ type: 'pkcs8', format: 'pem' });
const PEM_BODY = PEM.split('\n')[1];

const AGENT_SECRET = 'MARKER-AGENT-SECRET-0001';
const SERVICE_SECRET = 'MARKER-SERVICE-SECRET-0001';
const SCHEMA_SECRET = 'MARKER-SCHEMA-SECRET-0001';

const tenant = () => ({
  journey: 'service-account',
  realms: ['alpha', 'bravo'],
  acceptWrites: true,
  idmConfigWrites: true,
  agents: {
    alpha: {
      IdentityGatewayAgent: [
        {
          _id: 'matrix-gateway',
          _type: { _id: 'IdentityGatewayAgent', name: 'Identity Gateway' },
          userpassword: AGENT_SECRET,
        },
      ],
    },
  },
  realmServices: {
    realms: {
      alpha: [
        {
          _id: 'matrixService',
          body: {
            _id: '',
            _type: { _id: 'matrixService', name: 'Matrix Service' },
            clientSecret: SERVICE_SECRET,
            enabled: true,
          },
        },
      ],
    },
    global: [],
  },
  idmConfig: {
    managed: {
      _id: 'managed',
      objects: [
        {
          name: 'alpha_matrix',
          schema: {
            properties: {
              apiKey: { type: 'string', default: SCHEMA_SECRET },
            },
          },
          onCreate: { type: 'text/javascript', source: PEM },
          onUpdate: { type: 'text/javascript', source: 'object.a = 1;' },
        },
      ],
    },
  },
});

/** The text of every file below a folder, by its path in the folder. */
function filesOf(folder) {
  return Object.fromEntries(
    fs
      .readdirSync(folder, { recursive: true })
      .filter((name) => fs.statSync(path.join(folder, name)).isFile())
      .map((name) => [
        name,
        fs.readFileSync(path.join(folder, name), 'utf8'),
      ])
  );
}

suite('the export files that the command line writes from a read', () => {
  const exportKey = randomBytes(32).toString('base64');
  let fakeAm;
  let home;
  let work;
  let record;

  beforeAll(() => {
    ensureFrodoArtifact();
  });

  beforeEach(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-encrypt-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-encrypt-work-'));
    record = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({ recordPath: record, ...tenant() });
  });

  afterEach(() => {
    fakeAm?.stop();
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  });

  /** Runs `frodo <command> <host> <options>` of the built CLI in the working folder. */
  function frodo(command, options, env = {}) {
    const args = [
      ...command.split(' '),
      `http://127.0.0.1:${fakeAm.port}/am`,
      ...options,
      '--type',
      'cloud',
    ];
    return new Promise((resolve, reject) => {
      const child = cp.spawn(binaryPath, args, {
        cwd: work,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          HOME: home,
          USERPROFILE: home,
          FRODO_SA_ID: 'test-account',
          FRODO_SA_JWK: serviceAccountJwk,
          FRODO_EXPORT_KEY: exportKey,
          FRODO_MASTER_KEY: '',
          FRODO_MASTER_KEY_PATH: path.join(home, 'masterkey.key'),
          FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
          FRODO_TEST: '1',
          FRODO_NO_CACHE: 'true',
          FRODO_NO_PROMPT: '1',
          FRODO_NO_UPDATE_CHECK: '1',
          NODE_OPTIONS: '',
          NO_COLOR: '1',
          ...env,
        },
      });
      let stderr = '';
      child.stdout.on('data', () => undefined);
      child.stderr.on('data', (chunk) => (stderr += chunk));
      child.once('error', reject);
      child.once('close', (status) => resolve({ status, stderr }));
    });
  }

  /** No file holds a marker, and no master key was made: the export key was used. */
  function expectNothingInTheClear(files) {
    for (const [name, text] of Object.entries(files)) {
      expect({ name, text }).toEqual({
        name,
        text: expect.not.stringMatching(
          new RegExp(
            [AGENT_SECRET, SERVICE_SECRET, SCHEMA_SECRET, PEM_BODY]
              .map((marker) => marker.replace(/[+/\\]/g, '\\$&'))
              .join('|')
          )
        ),
      });
    }
    expect(fs.existsSync(path.join(home, 'masterkey.key'))).toBe(false);
  }

  test(
    'agent export -A encrypts, and an import of the file sends the secret again',
    async () => {
      const run = await frodo('agent export', ['-A', '-D', work]);
      expect(run.status).toBe(0);
      expect(run.stderr).toContain(
        'Secrets are encrypted in the file, with the key in FRODO_EXPORT_KEY'
      );
      const files = filesOf(work);
      const [name] = Object.keys(files);
      expect(
        JSON.parse(files[name]).agent['matrix-gateway'].userpassword
      ).toHaveProperty('$frodoSecret');
      expectNothingInTheClear(files);

      fs.rmSync(record, { force: true });
      const imported = await frodo('agent import', [
        '-i',
        'matrix-gateway',
        '-f',
        path.join(work, name),
      ]);
      expect(imported.status).toBe(0);
      const put = readRequests(record).find(
        (request) =>
          request.method === 'PUT' && request.url.includes('matrix-gateway')
      );
      expect(JSON.parse(put.body).userpassword).toBe(AGENT_SECRET);
    },
    TIMEOUT
  );

  test(
    'service export -A encrypts',
    async () => {
      const run = await frodo('service export', ['-A', '-D', work]);
      expect(run.status).toBe(0);
      expect(run.stderr).toContain('Secrets are encrypted in the file');
      const files = filesOf(work);
      expect(
        Object.values(files).some((text) => text.includes('$frodoSecret'))
      ).toBe(true);
      expectNothingInTheClear(files);
    },
    TIMEOUT
  );

  test(
    'idm schema object export encrypts, and writes no file of an encrypted script',
    async () => {
      const run = await frodo('idm schema object export', [
        '-o',
        'alpha_matrix',
        '-D',
        work,
      ]);
      expect(run.status).toBe(0);
      expect(run.stderr).toContain(
        'Not extracted to a file of its own, because it holds a secret and is encrypted: alpha_matrix (onCreate).'
      );
      const files = filesOf(work);
      // the script without a secret has its file, the encrypted one has none
      expect(Object.keys(files).filter((name) => name.endsWith('.js'))).toEqual(
        [expect.stringContaining('onUpdate')]
      );
      const object = JSON.parse(
        files[Object.keys(files).find((name) => name.endsWith('.json'))]
      );
      expect(object.onCreate.source).toHaveProperty('$frodoSecret');
      expect(object.schema.properties.apiKey.default).toHaveProperty(
        '$frodoSecret'
      );
      expectNothingInTheClear(files);
    },
    TIMEOUT
  );

  test(
    'idm schema property export encrypts a secret default, and an import of the file sends it again',
    async () => {
      const run = await frodo('idm schema property export', [
        '-o',
        'alpha_matrix',
        '-p',
        'apiKey',
        '-D',
        work,
      ]);
      expect(run.status).toBe(0);
      const files = filesOf(work);
      const [name] = Object.keys(files);
      expect(JSON.parse(files[name]).default).toHaveProperty('$frodoSecret');
      expectNothingInTheClear(files);

      // the import merges the definition into the managed object, so it opens the entry itself
      fs.rmSync(record, { force: true });
      const imported = await frodo('idm schema property import', [
        '-o',
        'alpha_matrix',
        '-p',
        'apiKey',
        '-f',
        path.join(work, name),
        '-y',
      ]);
      expect(imported.status).toBe(0);
      // the question shows both definitions, and no secret of either
      expect(imported.stderr).toContain('"type": "string"');
      expect(imported.stderr).toContain('"default": "<redacted>"');
      expect(imported.stderr).not.toContain(SCHEMA_SECRET);
      const put = readRequests(record).find(
        (request) =>
          request.method === 'PUT' && request.url.includes('config/managed')
      );
      expect(
        JSON.parse(put.body).objects[0].schema.properties.apiKey.default
      ).toBe(SCHEMA_SECRET);
    },
    TIMEOUT
  );

  test.each([
    [
      'import of a file that holds its secret in the clear',
      (file) => ['idm schema property import', ['-f', file, '-y']],
    ],
    [
      'update',
      () => ['idm schema property update', ['--description', 'zion', '-y']],
    ],
  ])(
    'the question of idm schema property %s prints no secret',
    async (_, command) => {
      const file = path.join(work, 'apiKey.json');
      fs.writeFileSync(
        file,
        JSON.stringify({ type: 'string', default: 'MARKER-FILE-SECRET-0001' })
      );
      const [words, options] = command(file);

      const run = await frodo(words, [
        '-o',
        'alpha_matrix',
        '-p',
        'apiKey',
        ...options,
      ]);

      expect(run.stderr).toContain('Proposed:');
      expect(run.stderr).toContain('"default": "<redacted>"');
      expect(run.stderr).not.toContain(SCHEMA_SECRET);
      expect(run.stderr).not.toContain('MARKER-FILE-SECRET');
    },
    TIMEOUT
  );

  test(
    'idm schema property import of an encrypted secret under another property name writes nothing',
    async () => {
      await frodo('idm schema property export', [
        '-o',
        'alpha_matrix',
        '-p',
        'apiKey',
        '-D',
        work,
      ]);
      const [name] = Object.keys(filesOf(work));

      fs.rmSync(record, { force: true });
      const imported = await frodo('idm schema property import', [
        '-o',
        'alpha_matrix',
        '-p',
        'otherKey',
        '-f',
        path.join(work, name),
        '-y',
      ]);
      expect(imported.status).toBe(1);
      expect(imported.stderr).toContain('cannot be opened there');
      expect(
        readRequests(record).filter((request) => request.method !== 'GET')
      ).toEqual([
        // the sign-in of the service account
        expect.objectContaining({
          url: expect.stringContaining('access_token'),
        }),
      ]);
    },
    TIMEOUT
  );
});
