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

  async function push(...more) {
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
          ...more,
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
    'refuses an empty mappings folder without sending a write, also when -y says that the deletion needs no question',
    async () => {
      const { code, output } = await push('-y');

      expect(code).toBe(1);
      expect(output).toContain(
        'Nothing was sent: the file set holds no mapping, and replacing the sync configuration with an empty list would delete every mapping.'
      );
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  it(
    'writes the mappings from a populated folder (-y: the tenant holds a mapping that the folder lacks)',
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

      const { code } = await push('-y');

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

  it(
    'without -y and without a terminal refuses to delete the mapping that the folder lacks, names -y and --dry-run, and sends nothing',
    async () => {
      const folder = path.join(work, 'sync/mappings/newMapping');
      fs.mkdirSync(folder);
      fs.writeFileSync(
        path.join(folder, 'newMapping.json'),
        JSON.stringify({ name: 'newMapping', source: 'a', target: 'b' })
      );

      const { code, output } = await push();

      expect(code).toBe(1);
      expect(output).toContain('Refusing to delete 1 connector mapping');
      expect(output).toContain('-y/--yes');
      expect(output).toContain('--dry-run');
      expect(output).toContain('Nothing was sent.');
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  it(
    '--dry-run shows what would be replaced, added and deleted and sends nothing',
    async () => {
      const folder = path.join(work, 'sync/mappings/newMapping');
      fs.mkdirSync(folder);
      fs.writeFileSync(
        path.join(folder, 'newMapping.json'),
        JSON.stringify({ name: 'newMapping', source: 'a', target: 'b' })
      );

      const { code, output } = await push('--dry-run');

      expect(code).toBe(0);
      expect(output).toContain('existing');
      expect(output).toContain('newMapping');
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  describe('--dry-run checks the folder as the push does', () => {
    const put = (file, text) => {
      fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
      fs.writeFileSync(path.join(work, file), text);
    };
    const mapping = (name, extra = {}) =>
      JSON.stringify({
        name,
        source: 'managed/alpha_user',
        target: `system/${name}/account`,
        ...extra,
      });

    // a folder that the push refuses, and the words that say why
    const REFUSED = {
      'two folders that hold one name': {
        files: {
          'sync/mappings/one/one.json': mapping('same'),
          'sync/mappings/two/two.json': mapping('same'),
        },
        says: 'holds the same name as the file',
      },
      'a script that leaves the folder': {
        files: {
          'sync/mappings/one/one.json': mapping('one', {
            onCreate: { type: 'text/javascript', file: '../outside.js' },
          }),
        },
        says: 'must stay inside the config folder',
      },
      'a script file that is not there': {
        files: {
          'sync/mappings/one/one.json': mapping('one', {
            onCreate: { type: 'text/javascript', file: 'one.onCreate.js' },
          }),
        },
        says: 'The file of the script in "onCreate" does not exist.',
      },
      'a file that holds the id of a mapping configuration': {
        files: {
          'sync/mappings/one/one.json': mapping('one', { _id: 'mapping/one' }),
        },
        says: 'it is a mapping configuration',
      },
    };

    it.each(Object.entries(REFUSED))(
      '%s: the dry run and -y both fail with the same words, and neither writes',
      async (_what, { files, says }) => {
        for (const [file, text] of Object.entries(files)) put(file, text);

        const dry = await push('--dry-run');
        fakeAm.stop();
        const yes = await push('-y');

        expect(dry.code).toBe(1);
        expect(yes.code).toBe(1);
        expect(dry.output).toContain(says);
        expect(yes.output).toContain(says);
        expect(dry.output).toContain('Dry run: nothing was replaced');
        expect(writes()).toEqual([]);
      },
      TIMEOUT * 2
    );

    it(
      'a folder that is a link out of the tree is refused by both, and a file that names an ESV is the one thing that the dry run does not check',
      async () => {
        // a link out of the tree
        const outside = path.join(home, 'outside');
        fs.mkdirSync(outside);
        fs.writeFileSync(path.join(outside, 'one.json'), mapping('one'));
        fs.mkdirSync(path.join(work, 'sync/mappings'), { recursive: true });
        fs.symlinkSync(outside, path.join(work, 'sync/mappings/one'));

        const dry = await push('--dry-run');
        fakeAm.stop();
        const yes = await push('-y');

        expect(dry.code).toBe(1);
        expect(yes.code).toBe(1);
        expect(dry.output).toContain('leads out of the folder of the file set');
        expect(yes.output).toContain('leads out of the folder of the file set');
        expect(writes()).toEqual([]);
      },
      TIMEOUT * 2
    );

    it(
      'a file that names an ESV that the tenant does not hold: the dry run cannot ask the tenant and says so, the push refuses; neither writes',
      async () => {
        put(
          'sync/mappings/one/one.json',
          mapping('one', { description: 'uses &{esv.no.such}' })
        );

        const dry = await push('--dry-run');
        fakeAm.stop();
        const yes = await push('-y');

        expect(dry.code).toBe(0);
        expect(dry.output).toContain(
          'The ESV placeholders that the files name are not checked against the ESVs of the tenant'
        );
        expect(yes.code).toBe(1);
        expect(yes.output).toContain('esv.no.such');
        expect(writes()).toEqual([]);
      },
      TIMEOUT * 2
    );
  });
});
