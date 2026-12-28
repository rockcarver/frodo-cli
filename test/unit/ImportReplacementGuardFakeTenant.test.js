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

/**
 * The imports, and `config push raw` of `openidm/config/sync`, that write the configuration `managed` or `sync` of IDM as a
 * whole, the REAL CLI of this checkout against a fake tenant (test/utils/FakeAm.mjs, in a separate process), with no
 * terminal. Each deletes the managed object types or the connector mappings of the tenant that the data lacks, and a command
 * that can delete more than the one object it names asks first
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md):
 * - without a terminal and without -y or --dry-run it refuses, sends nothing and exits 1;
 * - -y asks nothing and reads nothing for the question;
 * - an import that deletes nothing asks nothing;
 * - --dry-run shows what would be replaced, added and deleted and sends nothing.
 * The pushes of the managed objects are ConfigManagerManagedObjectsGuardFakeTenant.test.js. No tenant, no secrets, no master
 * key, no terminal. Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

const type = (name, extra = {}) => ({ name, ...extra });
const mapping = (name) => ({
  name,
  _id: `sync/${name}`,
  source: 'managed/alpha_user',
  target: `system/${name}/account`,
});
const managed = (...types) => ({ _id: 'managed', objects: types });
const sync = (...names) => ({ _id: 'sync', mappings: names.map(mapping) });

suite(
  'an import that replaces the managed or the sync configuration asks before it deletes (fake tenant, no terminal)',
  () => {
    let home;
    let work;
    let record;
    let fakeAm;

    beforeAll(() => ensureFrodoArtifact());

    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-import-guard-home-'));
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-import-guard-work-'));
      record = path.join(home, 'requests.jsonl');
    });

    afterEach(() => {
      fakeAm?.stop();
      fakeAm = undefined;
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(work, { recursive: true, force: true });
    });

    const put = (file, content) => {
      const target = path.join(work, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(
        target,
        typeof content === 'string' ? content : JSON.stringify(content)
      );
    };

    const HELD = ['alpha_user', 'alpha_role', 'alpha_group'];
    const MAPPINGS = ['zion', 'matrix'];

    /** Starts a tenant that holds the three types and the two mappings, and runs `frodo <args>` against it. */
    async function run(args) {
      fakeAm = await startFakeAm({
        journey: 'service-account',
        recordPath: record,
        acceptWrites: true,
        emptyCollections: true,
        idmEntities: {
          managed: managed(...HELD.map((name) => type(name))),
          sync: sync(...MAPPINGS),
        },
      });
      return new Promise((resolve, reject) => {
        const child = cp.spawn(
          binaryPath,
          [
            ...args,
            `http://127.0.0.1:${fakeAm.port}/am`,
            'alpha',
            '-m',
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

    const sent = () =>
      fs.existsSync(record)
        ? readRequests(record).filter(
            ({ url }) =>
              url.includes('/openidm/') && !url.includes('/managed/svcacct/')
          )
        : [];
    /** The writes of IDM, as `METHOD config/<id>`. */
    const writes = () =>
      sent()
        .filter(({ method }) => method !== 'GET')
        .map(
          ({ method, url }) =>
            `${method} ${url.split('?')[0].split('/openidm/')[1]}`
        );
    const reads = () =>
      sent()
        .filter(({ method }) => method === 'GET')
        .map(({ url }) => url.split('?')[0].split('/openidm/')[1])
        .filter((url) => /^config\/(managed|sync)$/.test(url));
    /** The names of the types that the write of `managed` holds. */
    const written = () =>
      sent()
        .filter(
          ({ method, url }) =>
            method === 'PUT' && url.includes('/openidm/config/managed')
        )
        .map(({ body }) => JSON.parse(body).objects.map(({ name }) => name));

    const TYPES_REFUSAL = (source) =>
      `Refusing to delete 2 managed object types that the tenant holds and the ${source} lacks (alpha_role, alpha_group) without confirmation`;
    const MAPPING_REFUSAL = (source) =>
      `Refusing to delete 1 connector mapping that the tenant holds and the ${source} lacks (matrix) without confirmation`;

    const ONE_TYPE = { idm: { managed: managed(type('alpha_user')) } };

    describe('idm import', () => {
      const ways = {
        '-i managed': ['-i', 'managed', '-f', 'managed.idm.json'],
        '-f alone': ['-f', 'managed.idm.json'],
        '-a': ['-a', '-f', 'managed.idm.json'],
      };

      it.each(Object.entries(ways))(
        '%s without -y refuses before anything is written',
        async (_, args) => {
          put('managed.idm.json', ONE_TYPE);

          const { code, output } = await run(['idm', 'import', ...args]);

          expect(code).toBe(1);
          expect(output).toContain('lacks (alpha_role, alpha_group)');
          expect(output).toContain('Pass -y/--yes to delete without asking');
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it.each(Object.entries(ways))(
        '%s with -y writes and reads nothing for the question',
        async (_, args) => {
          put('managed.idm.json', ONE_TYPE);

          const { code } = await run(['idm', 'import', ...args, '-y']);

          expect(code).toBe(0);
          expect(written()).toEqual([['alpha_user']]);
          expect(reads()).toEqual([]);
        },
        TIMEOUT
      );

      it.each(Object.entries(ways))(
        '%s with -d shows the plan and writes nothing',
        async (_, args) => {
          put('managed.idm.json', ONE_TYPE);

          const { code, output } = await run(['idm', 'import', ...args, '-d']);

          expect(code).toBe(0);
          expect(output).toContain(
            'deleted (only on the tenant): alpha_role, alpha_group'
          );
          expect(output).toContain(
            'Dry run: nothing was sent. The import would write these config entities: managed.'
          );
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'an import that holds every type of the tenant asks nothing',
        async () => {
          put('managed.idm.json', {
            idm: { managed: managed(...HELD.map((name) => type(name))) },
          });

          const { code } = await run([
            'idm',
            'import',
            '-i',
            'managed',
            '-f',
            'managed.idm.json',
          ]);

          expect(code).toBe(0);
          expect(written()).toEqual([HELD]);
        },
        TIMEOUT
      );

      it(
        '--raw of the sync configuration without mappings is refused: every mapping would be deleted',
        async () => {
          put('sync.json', { _id: 'sync', mappings: [] });

          const { code, output } = await run([
            'idm',
            'import',
            '-i',
            'sync',
            '--raw',
            '-f',
            'sync.json',
          ]);

          expect(code).toBe(1);
          expect(output).toContain(
            'Refusing to delete 2 connector mappings that the tenant holds and the file sync.json lacks (zion, matrix)'
          );
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-a says what it would delete from both configurations, and writes nothing',
        async () => {
          put('all.idm.json', {
            idm: {
              managed: managed(type('alpha_user')),
              sync: sync('zion'),
            },
          });

          const { code, output } = await run([
            'idm',
            'import',
            '-a',
            '-f',
            'all.idm.json',
            '--allow-failures',
          ]);

          expect(code).toBe(1);
          expect(output).toContain(TYPES_REFUSAL('file all.idm.json'));
          expect(output).toContain(MAPPING_REFUSAL('file all.idm.json'));
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-a with an entities file that names neither asks nothing and reads neither',
        async () => {
          put('all.idm.json', {
            idm: {
              managed: managed(type('alpha_user')),
              audit: { _id: 'audit' },
            },
          });
          put('entities.json', { idm: ['audit'] });

          const { code } = await run([
            'idm',
            'import',
            '-a',
            '-f',
            'all.idm.json',
            '-e',
            'entities.json',
          ]);

          expect(code).toBe(0);
          expect(reads()).toEqual([]);
          expect(writes()).toEqual(['PUT config/audit']);
        },
        TIMEOUT
      );

      it(
        '-A refuses before any entity of the directory is written, the other ones included',
        async () => {
          put('dir/audit/audit.idm.json', { idm: { audit: { _id: 'audit' } } });
          put('dir/managed/managed.idm.json', ONE_TYPE);
          put('dir/sync/sync.idm.json', { idm: { sync: sync('zion') } });

          const { code, output } = await run([
            'idm',
            'import',
            '-A',
            '-D',
            'dir',
          ]);

          expect(code).toBe(1);
          expect(output).toContain('lacks (alpha_role, alpha_group)');
          expect(output).toContain('lacks (matrix)');
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );
    });

    describe('idm schema object import', () => {
      const WITH_SCHEMA = {
        idm: {
          managed: managed(type('alpha_user', { schema: { properties: {} } })),
        },
      };

      it(
        'without -y a file without a schema is refused for its deletions',
        async () => {
          put('managed.idm.json', ONE_TYPE);

          const { code, output } = await run([
            'idm',
            'schema',
            'object',
            'import',
            '-f',
            'managed.idm.json',
          ]);

          expect(code).toBe(1);
          expect(output).toContain(TYPES_REFUSAL('file managed.idm.json'));
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it.each([
        [
          '-f',
          ['-f', 'dir/managed/managed.idm.json'],
          'file dir/managed/managed.idm.json',
        ],
        ['-D', ['-D', 'dir'], 'directory dir'],
      ])(
        '%s without -y a file with a schema is refused for it, and the deletions are listed too, so that nobody gives -y without having seen them',
        async (_, args, source) => {
          put('dir/managed/managed.idm.json', WITH_SCHEMA);

          const { code, output } = await run([
            'idm',
            'schema',
            'object',
            'import',
            ...args,
          ]);

          expect(code).toBe(1);
          expect(output).toContain(TYPES_REFUSAL(source));
          expect(output).toContain('- alpha_user');
          expect(output).toContain('Import aborted.');
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it.each([
        ['-f', ['-f', 'dir/managed/managed.idm.json']],
        ['-D', ['-D', 'dir']],
      ])(
        '%s with -d shows the schema types and the deletions, asks nothing and writes nothing',
        async (_, args) => {
          put('dir/managed/managed.idm.json', WITH_SCHEMA);

          const { code, output } = await run([
            'idm',
            'schema',
            'object',
            'import',
            ...args,
            '-d',
          ]);

          expect(code).toBe(0);
          expect(output).toContain('- alpha_user');
          expect(output).toContain(
            'deleted (only on the tenant): alpha_role, alpha_group'
          );
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-y writes the file',
        async () => {
          put('managed.idm.json', WITH_SCHEMA);

          const { code } = await run([
            'idm',
            'schema',
            'object',
            'import',
            '-f',
            'managed.idm.json',
            '-y',
          ]);

          expect(code).toBe(0);
          expect(written()).toEqual([['alpha_user']]);
          expect(reads()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-o -d says that one type would be merged and writes nothing',
        async () => {
          put('one.json', type('alpha_user', { schema: {} }));

          const { code, output } = await run([
            'idm',
            'schema',
            'object',
            'import',
            '-o',
            '-f',
            'one.json',
            '-d',
          ]);

          expect(code).toBe(0);
          expect(output).toContain('no type is deleted');
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );
    });

    describe('config import', () => {
      const everything = (idm) => ({
        meta: {},
        global: { idm },
        realm: {},
      });
      const lacking = {
        managed: managed(type('alpha_user')),
        sync: sync('zion'),
        audit: { _id: 'audit' },
      };

      it(
        '-a without -y says what it would delete from both configurations and writes nothing at all, also with --allow-failures',
        async () => {
          put('everything.json', everything(lacking));

          const { code, output } = await run([
            'config',
            'import',
            '-a',
            '-f',
            'everything.json',
            '--allow-failures',
          ]);

          expect(code).toBe(1);
          expect(output).toContain(
            TYPES_REFUSAL('export file everything.json')
          );
          expect(output).toContain(
            MAPPING_REFUSAL('export file everything.json')
          );
          expect(sent().filter(({ method }) => method !== 'GET')).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-d shows the plans, says what it did not look at, and writes nothing, with --clean too',
        async () => {
          put('everything.json', everything(lacking));

          const { code, output } = await run([
            'config',
            'import',
            '-a',
            '-f',
            'everything.json',
            '--clean',
            '-d',
          ]);

          expect(code).toBe(0);
          expect(output).toContain(
            'deleted (only on the tenant): alpha_role, alpha_group'
          );
          expect(output).toContain('deleted (only on the tenant): matrix');
          expect(output).toContain(
            'what else the import holds was not checked'
          );
          expect(sent().filter(({ method }) => method !== 'GET')).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-y writes the types of the export',
        async () => {
          put('everything.json', everything(lacking));

          const { output } = await run([
            'config',
            'import',
            '-a',
            '-f',
            'everything.json',
            '-y',
          ]);

          expect(output).not.toContain('Refusing');
          expect(written()).toEqual([['alpha_user']]);
          expect(reads().filter((url) => url === 'config/managed')).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '--dynamic does not write the configuration objects and so asks nothing',
        async () => {
          put('everything.json', everything(lacking));

          const { output } = await run([
            'config',
            'import',
            '-a',
            '-f',
            'everything.json',
            '--dynamic',
          ]);

          expect(output).not.toContain('Refusing');
          expect(reads()).toEqual([]);
          expect(written()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-A refuses the directory before anything is written',
        async () => {
          put('dir/global/idm/managed/managed.idm.json', {
            idm: { managed: managed(type('alpha_user')) },
          });
          // a directory whose only IDM file is managed.idm.json is not read (src/utils/Config.ts): an export holds more
          put('dir/global/idm/audit.idm.json', {
            idm: { audit: { _id: 'audit' } },
          });

          const { code, output } = await run([
            'config',
            'import',
            '-A',
            '-D',
            'dir',
          ]);

          expect(code).toBe(1);
          expect(output).toContain('lacks (alpha_role, alpha_group)');
          expect(sent().filter(({ method }) => method !== 'GET')).toEqual([]);
        },
        TIMEOUT
      );
    });

    describe('config push raw of openidm/config/sync', () => {
      const rawFile = (file, content) => put(`raw/${file}.json`, content);
      const push = (...args) => run(['config', 'push', 'raw', ...args]);

      it(
        'a file that lacks a mapping is refused before anything is written',
        async () => {
          rawFile('openidm/config/audit', { _id: 'audit' });
          rawFile('openidm/config/sync', sync('zion'));

          const { code, output } = await push('-D', '.');

          expect(code).toBe(1);
          expect(output).toContain(
            MAPPING_REFUSAL('file raw/openidm/config/sync.json')
          );
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'the files of both configurations are both named',
        async () => {
          rawFile('openidm/config/managed', managed(type('alpha_user')));
          rawFile('openidm/config/sync', sync('zion'));

          const { output } = await push('-D', '.');

          expect(output).toContain(
            TYPES_REFUSAL('file raw/openidm/config/managed.json')
          );
          expect(output).toContain(
            MAPPING_REFUSAL('file raw/openidm/config/sync.json')
          );
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-y writes the file',
        async () => {
          rawFile('openidm/config/sync', sync('zion'));

          const { code } = await push('-D', '.', '-y');

          expect(code).toBe(0);
          expect(writes()).toEqual(['PUT config/sync']);
        },
        TIMEOUT
      );

      it(
        'a file that holds every mapping asks nothing',
        async () => {
          rawFile('openidm/config/sync', sync(...MAPPINGS, 'oracle'));

          const { code } = await push('-D', '.');

          expect(code).toBe(0);
          expect(writes()).toEqual(['PUT config/sync']);
        },
        TIMEOUT
      );
    });
  }
);
