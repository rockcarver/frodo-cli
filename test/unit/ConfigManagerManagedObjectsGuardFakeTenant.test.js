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
 * The pushes that replace the configuration `managed` of IDM, the REAL CLI of this checkout against a fake tenant
 * (test/utils/FakeAm.mjs, in a separate process), with no terminal: `config push managed-objects` (the whole folder),
 * `config push all-static` (its `managed-objects` step) and `config push raw` (the file of `openidm/config/managed`). Each
 * of them deletes the managed object types of the tenant that the files lack, and a command that can delete more than the one
 * object it names asks first
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md):
 * - without a terminal and without -y or --dry-run it refuses, sends nothing, names the types and exits 1;
 * - -y asks nothing and reads nothing for the question;
 * - a tenant that holds no type that the files lack asks nothing;
 * - --dry-run shows what would be replaced, added and deleted, checks the files as the push does and sends nothing.
 * The terminal side (the plan, n, y) is ConfigManagerManagedObjectsGuard.pty.test.js. The request log of the fake tenant is
 * the proof of what was sent. No tenant, no secrets, no master key, no terminal. Skipped on Windows: the CLI binary shim is a
 * shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

const type = (name) => ({
  name,
  schema: { type: 'object', properties: {}, order: [], required: [] },
});
const mapping = (name) => ({
  name,
  source: 'managed/alpha_user',
  target: `system/${name}/account`,
});
const AUDIT = { _id: 'audit', auditServiceConfig: {} };

suite(
  'a push that replaces the managed configuration asks before it deletes a type (fake tenant, no terminal)',
  () => {
    let home;
    let work;
    let record;
    let fakeAm;

    beforeAll(() => ensureFrodoArtifact());

    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-mo-guard-home-'));
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-mo-guard-work-'));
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
    const inFolder = (...names) => {
      for (const name of names) {
        put(`managed-objects/${name}/${name}.json`, type(name));
      }
    };
    const rawFile = (file, content) => put(`raw/${file}.json`, content);
    const managedFile = (...names) =>
      rawFile('openidm/config/managed', {
        _id: 'managed',
        objects: names.map(type),
      });

    /**
     * Starts the fake tenant, which holds these types in its configuration `managed` (`null`: it has none, and answers 404),
     * and runs `frodo config push ...` against it.
     * @param {string[]|null} held the types of the tenant
     * @param {string[]} args the words of the command after `config push`
     * @param {object} [options] `stdin` what the command reads, `mappings` the mappings of the tenant, `fake` more options of the fake
     */
    async function push(held, args, { stdin, mappings, fake = {} } = {}) {
      fakeAm = await startFakeAm({
        journey: 'service-account',
        recordPath: record,
        acceptWrites: true,
        emptyCollections: true,
        idmEntities: {
          ...(held === null
            ? {}
            : { managed: { _id: 'managed', objects: held.map(type) } }),
          ...(mappings
            ? { sync: { _id: 'sync', mappings: mappings.map(mapping) } }
            : {}),
        },
        ...fake,
      });
      return new Promise((resolve, reject) => {
        const child = cp.spawn(
          binaryPath,
          [
            'config',
            'push',
            ...args,
            '-D',
            work,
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
            stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
          }
        );
        if (stdin !== undefined) child.stdin.end(stdin);
        let output = '';
        child.stdout.on('data', (chunk) => (output += chunk));
        child.stderr.on('data', (chunk) => (output += chunk));
        child.once('error', reject);
        child.once('close', (code) => resolve({ code, output }));
      });
    }

    const isLogin = ({ url }) =>
      /authenticate|oauth2\/(access_token|authorize)|serverinfo|sessions|environment\/scopes|\/json\/realms\?|_action=logout|managed\/svcacct\//.test(
        url
      );
    /** The requests after the login, as `METHOD /openidm/path`, in the order they were sent. */
    const requests = () =>
      readRequests(record)
        .filter((request) => !isLogin(request))
        .map(
          ({ method, url }) =>
            `${method} ${url.split('?')[0].replace(/^.*?(?=\/openidm\/)/, '')}`
        );
    const writes = () => requests().filter((line) => !line.startsWith('GET '));
    /** The names of the types that each write of the configuration `managed` holds. */
    const managedBodies = () =>
      readRequests(record)
        .filter(
          ({ method, url }) =>
            method === 'PUT' && url.includes('/openidm/config/managed')
        )
        .map(({ body }) => JSON.parse(body).objects.map(({ name }) => name));

    const HELD = ['alpha_user', 'alpha_role', 'alpha_group'];
    const REFUSAL =
      'Refusing to delete 2 managed object types that the tenant holds and the folder managed-objects lacks (alpha_role, alpha_group) without confirmation: there is no interactive terminal to ask. Pass -y/--yes to delete without asking, or --dry-run to only show what would be deleted.';

    describe('push managed-objects', () => {
      it(
        'without -y: a folder that lacks types of the tenant is refused, exit 1, one read and no write, also with --allow-failures',
        async () => {
          inFolder('alpha_user');

          const { code, output } = await push(HELD, [
            'managed-objects',
            '--allow-failures',
          ]);

          expect(code).toBe(1);
          expect(output).toContain(REFUSAL);
          expect(output).toContain('Nothing was sent.');
          expect(requests()).toEqual(['GET /openidm/config/managed']);
        },
        TIMEOUT
      );

      it(
        '-y replaces without a question and without a read',
        async () => {
          inFolder('alpha_user');

          const { code, output } = await push(HELD, ['managed-objects', '-y']);

          expect(code).toBe(0);
          expect(output).not.toContain('Refusing');
          expect(requests()).toEqual(['PUT /openidm/config/managed']);
          expect(managedBodies()).toEqual([['alpha_user']]);
        },
        TIMEOUT
      );

      it(
        'a folder that holds every type of the tenant, and one more, asks nothing',
        async () => {
          inFolder(...HELD, 'alpha_organization');

          const { code } = await push(HELD, ['managed-objects']);

          expect(code).toBe(0);
          expect(requests()).toEqual([
            'GET /openidm/config/managed',
            'PUT /openidm/config/managed',
          ]);
        },
        TIMEOUT
      );

      it(
        'a tenant without the configuration managed holds no type that could be deleted',
        async () => {
          inFolder('alpha_user');

          const { code } = await push(null, ['managed-objects']);

          expect(code).toBe(0);
          expect(managedBodies()).toEqual([['alpha_user']]);
        },
        TIMEOUT
      );

      it(
        'a configuration of the tenant that cannot be read is no empty one: exit 1 and nothing is written',
        async () => {
          inFolder('alpha_user');

          const { code, output } = await push(HELD, ['managed-objects'], {
            fake: {
              failRequests: [{ method: 'GET', path: '/openidm/config/managed' }],
            },
          });

          expect(code).toBe(1);
          expect(output).toContain(
            'Error reading the managed objects of the tenant'
          );
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-d shows what would be replaced, added and deleted and sends nothing, with -y too',
        async () => {
          inFolder('alpha_user', 'alpha_organization');

          const { code, output } = await push(HELD, [
            'managed-objects',
            '-d',
            '-y',
          ]);

          expect(code).toBe(0);
          expect(output).toContain(
            'The managed configuration of the tenant would be replaced with the managed object types of the folder managed-objects:'
          );
          expect(output).toContain('replaced (in both): alpha_user');
          expect(output).toContain(
            'added (only in the folder): alpha_organization'
          );
          expect(output).toContain(
            'deleted (only on the tenant): alpha_role, alpha_group'
          );
          expect(output).toContain(
            'Dry run: nothing was replaced and nothing was pushed.'
          );
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-d of a folder that cannot be used exits 1 and names the file, also with --allow-failures, and sends nothing',
        async () => {
          inFolder('alpha_user');
          put('managed-objects/alpha_role/alpha_role.json', '{ not json');

          const { code, output } = await push(HELD, [
            'managed-objects',
            '--dry-run',
            '--allow-failures',
          ]);

          expect(code).toBe(1);
          expect(output).toContain(
            'cannot be used (the push would fail and send nothing): managed-objects/alpha_role/alpha_role.json'
          );
          expect(output).toContain('Error importing managed objects');
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-d of a file of the schema that cannot be used exits 1 and names it alone, also with --allow-failures, and sends nothing',
        async () => {
          inFolder(...HELD);
          put(
            'managed-objects/alpha_user/schema/alpha_user.schema.manager.json',
            '[]'
          );

          const { code, output } = await push(HELD, [
            'managed-objects',
            '-d',
            '--allow-failures',
          ]);

          expect(code).toBe(1);
          expect(output).toContain(
            'alpha_user/schema/alpha_user.schema.manager.json: The file managed-objects/alpha_user/schema/alpha_user.schema.manager.json does not hold a JSON object.'
          );
          expect(output).not.toContain('another one cannot');
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-d writes no file of the schema of a usable folder',
        async () => {
          inFolder(...HELD);
          put(
            'managed-objects/alpha_user/schema/alpha_user.schema.manager.json',
            { type: 'relationship' }
          );

          const { code } = await push(HELD, ['managed-objects', '-d'], {
            fake: { idmSchemaProperties: {} },
          });

          expect(code).toBe(0);
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-d with -i is refused before the login: nothing is sent at all',
        async () => {
          inFolder('alpha_user');

          const { code, output } = await push(HELD, [
            'managed-objects',
            '-d',
            '-i',
            'alpha_user',
          ]);

          expect(code).toBe(1);
          expect(output).toContain(
            '--dry-run only shows what a push of all the managed objects would replace and delete.'
          );
          expect(fs.existsSync(record) ? readRequests(record) : []).toEqual([]);
        },
        TIMEOUT
      );

      it.each([
        ['that is not there', () => {}, 'does not exist'],
        [
          'that holds no folder of a type',
          () => put('managed-objects/notes.txt', 'keep'),
          'the file set holds no managed object',
        ],
      ])(
        'a folder %s is the push’s own business: no question, and no read of the tenant',
        async (_, make, words) => {
          make();

          const { code, output } = await push(HELD, ['managed-objects']);

          expect(code).toBe(1);
          expect(output).toContain(words);
          expect(output).not.toContain('Refusing');
          expect(requests()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'a file that cannot be used stops the push by itself: no question, the words of the push, nothing is written',
        async () => {
          inFolder('alpha_user');
          put('managed-objects/alpha_role/alpha_role.json', '{ not json');

          const { code, output } = await push(HELD, ['managed-objects']);

          expect(code).toBe(1);
          expect(output).not.toContain('Refusing');
          expect(output).toContain('Error importing managed objects');
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-i merges one type without a question: nothing is deleted',
        async () => {
          inFolder('alpha_user');

          const { code } = await push(HELD, [
            'managed-objects',
            '-i',
            'alpha_user',
          ]);

          expect(code).toBe(0);
          expect(managedBodies()).toEqual([HELD]);
        },
        TIMEOUT
      );
    });

    describe('push all-static', () => {
      const tree = () => {
        put('audit/audit.json', AUDIT);
        inFolder('alpha_user');
      };

      it(
        'refused before any step writes, the steps before the managed objects included, also with --allow-failures',
        async () => {
          tree();

          const { code, output } = await push(HELD, [
            'all-static',
            '--allow-failures',
          ]);

          expect(code).toBe(1);
          expect(output).toContain(REFUSAL);
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'the refusal names the types and the mappings, so that nobody gives -y having seen one of them only',
        async () => {
          tree();
          put('sync/mappings/zion/zion.json', mapping('zion'));

          const { code, output } = await push(HELD, ['all-static'], {
            mappings: ['zion', 'matrix'],
          });

          expect(code).toBe(1);
          expect(output).toContain(REFUSAL);
          expect(output).toContain(
            'Refusing to delete 1 connector mapping that the tenant holds and the folder sync/mappings lacks (matrix)'
          );
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-y pushes every step, and the configuration managed with the types of the folder only',
        async () => {
          tree();

          const { code } = await push(HELD, ['all-static', '-y']);

          expect(code).toBe(0);
          expect(managedBodies()).toEqual([['alpha_user']]);
          expect(writes()).toContain('PUT /openidm/config/audit');
          expect(requests()).not.toContain('GET /openidm/config/managed');
        },
        TIMEOUT
      );

      it(
        '--dry-run shows the plan of the managed objects, names the other steps and sends nothing',
        async () => {
          tree();

          const { code, output } = await push(HELD, [
            'all-static',
            '--dry-run',
          ]);

          expect(code).toBe(0);
          expect(output).toContain(
            'deleted (only on the tenant): alpha_role, alpha_group'
          );
          expect(output).toContain('Looked at (see above): managed-objects.');
          expect(output).toContain('Not looked at: audit.');
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );
    });

    describe('push raw', () => {
      const RAW_REFUSAL =
        'Refusing to delete 2 managed object types that the tenant holds and the file raw/openidm/config/managed.json lacks (alpha_role, alpha_group) without confirmation';

      it(
        'the file of openidm/config/managed that lacks types is refused before anything is written, the files before it included',
        async () => {
          rawFile('openidm/config/audit', AUDIT);
          managedFile('alpha_user');

          const { code, output } = await push(HELD, [
            'raw',
            '--allow-failures',
          ]);

          expect(code).toBe(1);
          expect(output).toContain(RAW_REFUSAL);
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-y writes every file',
        async () => {
          rawFile('openidm/config/audit', AUDIT);
          managedFile('alpha_user');

          const { code } = await push(HELD, ['raw', '-y']);

          expect(code).toBe(0);
          expect(writes()).toEqual([
            'PUT /openidm/config/audit',
            'PUT /openidm/config/managed',
          ]);
          expect(requests()).not.toContain('GET /openidm/config/managed');
        },
        TIMEOUT
      );

      it(
        '-d lists what a push would write, shows the plan of the managed configuration and sends nothing',
        async () => {
          rawFile('openidm/config/audit', AUDIT);
          managedFile('alpha_user');

          const { code, output } = await push(HELD, ['raw', '-d']);

          expect(code).toBe(0);
          expect(output).toContain(
            "Would push raw config '/openidm/config/audit'."
          );
          expect(output).toContain(
            "Would push raw config '/openidm/config/managed'."
          );
          expect(output).toContain(
            'deleted (only on the tenant): alpha_role, alpha_group'
          );
          expect(output).toContain('Dry run: nothing was sent.');
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-d of a file that cannot be read exits 1, and 0 with --allow-failures, as the push does',
        async () => {
          rawFile('openidm/config/audit', AUDIT);
          rawFile('openidm/config/broken', '{ not json');

          const plain = await push(HELD, ['raw', '-d']);
          fakeAm.stop();
          const allowed = await push(HELD, ['raw', '-d', '--allow-failures']);

          expect(plain.code).toBe(1);
          expect(allowed.code).toBe(0);
          expect(plain.output).toContain(
            "Raw import of '/openidm/config/broken' failed"
          );
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'a file without a list of objects deletes every type, and is refused',
        async () => {
          rawFile('openidm/config/managed', { _id: 'managed' });

          const { code, output } = await push(HELD, ['raw']);

          expect(code).toBe(1);
          expect(output).toContain(
            'Refusing to delete 3 managed object types that the tenant holds'
          );
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'a file that holds every type of the tenant asks nothing',
        async () => {
          managedFile(...HELD);

          const { code } = await push(HELD, ['raw']);

          expect(code).toBe(0);
          expect(managedBodies()).toEqual([HELD]);
        },
        TIMEOUT
      );

      it.each([
        ['/openidm/config/managed'],
        ['openidm/config/managed'],
        ['openidm/config/../config/%6Danaged'],
      ])(
        '--stdin --path %s asks too, and without a terminal is refused',
        async (rawPath) => {
          const { code, output } = await push(
            HELD,
            ['raw', '--stdin', '--path', rawPath],
            {
              stdin: JSON.stringify({
                _id: 'managed',
                objects: [type('alpha_user')],
              }),
            }
          );

          expect(code).toBe(1);
          expect(output).toContain(
            'the configuration on standard input lacks (alpha_role, alpha_group)'
          );
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'another configuration asks nothing and reads nothing',
        async () => {
          rawFile('openidm/config/audit', AUDIT);
          managedFile('alpha_user');

          const { code } = await push(HELD, [
            'raw',
            '--path',
            '/openidm/config/audit',
          ]);

          expect(code).toBe(0);
          expect(requests()).toEqual(['PUT /openidm/config/audit']);
        },
        TIMEOUT
      );
    });
  }
);
