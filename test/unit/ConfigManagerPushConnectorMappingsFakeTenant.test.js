import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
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

suite('config push connector-mappings (fake tenant)', () => {
  let home;
  let work;
  let record;
  let fakeAm;

  beforeAll(() => ensureFrodoArtifact());

  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-mappings-home-'));
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-mappings-work-'));
    record = path.join(home, 'requests.jsonl');
    fs.mkdirSync(path.join(work, 'sync/mappings'), { recursive: true });
  });

  afterEach(() => {
    fakeAm?.stop();
    fakeAm = undefined;
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(work, { recursive: true, force: true });
  });

  async function push() {
    fakeAm = await startFakeAm({
      journey: 'service-account',
      recordPath: record,
      idmEntities: { sync: { _id: 'sync', mappings: [{ name: 'existing' }] } },
    });
    return new Promise((resolve, reject) => {
      const child = cp.spawn(
        binaryPath,
        [
          'config',
          'push',
          'connector-mappings',
          `http://127.0.0.1:${fakeAm.port}/am`,
          'alpha',
          '--type',
          'cloud',
        ],
        {
          cwd: work,
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            FRODO_REALM: '',
            FRODO_TEST: '',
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

  const writes = () =>
    readRequests(record).filter(
      ({ method, url }) =>
        ['PUT', 'PATCH', 'DELETE'].includes(method) ||
        (method === 'POST' &&
          !url.includes('/authenticate') &&
          !url.includes('/oauth2/access_token'))
    );

  it(
    'refuses an empty mappings folder without sending a write',
    async () => {
      const { code, output } = await push();

      expect(code).toBe(1);
      expect(output).toContain(
        'Nothing was sent: the file set holds no mapping, and replacing the sync configuration with an empty list would delete every mapping.'
      );
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  it(
    'writes the mappings from a populated folder',
    async () => {
      const mapping = {
        name: 'newMapping',
        source: 'managed/alpha_user',
        target: 'system/ldap/account',
      };
      const folder = path.join(work, 'sync/mappings/newMapping');
      fs.mkdirSync(folder);
      fs.writeFileSync(
        path.join(folder, 'newMapping.json'),
        JSON.stringify(mapping)
      );

      const { code } = await push();

      expect(code).toBe(0);
      expect(writes()).toHaveLength(1);
      expect(writes()[0]).toMatchObject({
        method: 'PUT',
        url: expect.stringContaining('/openidm/config/sync'),
      });
      expect(JSON.parse(writes()[0].body)).toEqual({
        _id: 'sync',
        mappings: [mapping],
      });
    },
    TIMEOUT
  );
});
