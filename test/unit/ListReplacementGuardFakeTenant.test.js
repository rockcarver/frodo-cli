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
 * The writes that replace a configuration of IDM which holds a list other than the managed object types and the connector
 * mappings: the security questions (`selfservice.kba`), the terms and conditions (`selfservice.terms`), the themes
 * (`ui/themerealm`), the connector servers (`provisioner.openicf.connectorinfoprovider`) and the organization privileges
 * (`privilegeAssignments`, `<realm>OrgPrivileges`), through their pushes, `push all-static`, `push raw`, `idm import` and
 * `config import`. The REAL CLI of this checkout
 * against a fake tenant (test/utils/FakeAm.mjs, in a separate process), with no terminal. A command that can delete more
 * than the one object it names asks first
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md):
 * without a terminal and without -y or --dry-run it refuses, sends nothing and exits 1; -y asks nothing and reads nothing
 * for the question; a write that deletes nothing asks nothing; --dry-run shows what would go and sends nothing. No tenant,
 * no secrets, no master key, no terminal. Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

const KBA_FILE = 'kba/selfservice.kba.json';
const TERMS_FILE = 'terms-conditions/terms-conditions.json';
const SERVERS_ID = 'provisioner.openicf.connectorinfoprovider';
const SERVERS_FILE = `sync/rcs/${SERVERS_ID}.json`;
const ASSIGNMENTS_FILE = 'org-privileges/privilegeAssignments.json';
const ALPHA_FILE = 'org-privileges/alphaOrgPrivileges.json';

const kba = (...ids) => ({
  _id: 'selfservice.kba',
  questions: Object.fromEntries(
    ids.map((id) => [id, { en: `Question ${id}` }])
  ),
});
const terms = (...versions) => ({
  _id: 'selfservice.terms',
  active: versions[0],
  versions: versions.map((version) => ({
    version,
    termsTranslations: { en: `Terms ${version}` },
  })),
});
const themes = (realms) => ({
  _id: 'ui/themerealm',
  realm: Object.fromEntries(
    Object.entries(realms).map(([realm, names]) => [
      realm,
      names.map((name) => ({ _id: `id-${name}`, name })),
    ])
  ),
});

const servers = (...names) => ({
  _id: SERVERS_ID,
  remoteConnectorClients: names.map((name) => ({ name, enabled: true })),
  remoteConnectorServers: [],
});
const assignments = (...names) => ({
  _id: 'privilegeAssignments',
  privilegeAssignments: names.map((name) => ({ name, privileges: [] })),
});
const privileges = (...names) => ({
  _id: 'alphaOrgPrivileges',
  privileges: names.map((name) => ({ name, actions: [] })),
});

/** What the tenant holds. */
const tenantEntities = () => ({
  'selfservice.kba': kba('1', '2'),
  'selfservice.terms': terms('0.1', '0.2'),
  'ui/themerealm': themes({ alpha: ['Zion', 'Matrix'], bravo: ['Oracle'] }),
  [SERVERS_ID]: servers('rcsA', 'rcsB'),
  privilegeAssignments: assignments('ownerA', 'adminB'),
  alphaOrgPrivileges: privileges('view', 'delete'),
});

suite(
  'a write that replaces a configuration which holds a list asks before it deletes (fake tenant, no terminal)',
  () => {
    let home;
    let work;
    let record;
    let fakeAm;

    beforeAll(() => ensureFrodoArtifact());

    beforeEach(() => {
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-list-guard-home-'));
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-list-guard-work-'));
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
      fs.writeFileSync(target, JSON.stringify(content));
    };

    /** Starts the tenant and runs `frodo <args>` against it. */
    async function run(args) {
      fakeAm = await startFakeAm({
        journey: 'service-account',
        recordPath: record,
        acceptWrites: true,
        emptyCollections: true,
        idmEntities: tenantEntities(),
        realms: ['alpha', 'bravo'],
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
    const idOf = (url) =>
      decodeURIComponent(url.split('?')[0].split('/openidm/')[1]);
    /** The writes of IDM, as `METHOD config/<id>`. */
    const writes = () =>
      sent()
        .filter(({ method }) => method !== 'GET')
        .map(({ method, url }) => `${method} ${idOf(url)}`);
    const reads = () =>
      sent()
        .filter(({ method }) => method === 'GET')
        .map(({ url }) => idOf(url))
        .filter((id) =>
          /^config\/(selfservice\.|ui\/themerealm|provisioner\.openicf\.connectorinfo|privilege|\w+OrgPrivileges)/.test(
            id
          )
        );

    const REFUSAL = {
      kba: (source) =>
        `Refusing to delete 1 security question that the tenant holds and the ${source} lacks (2) without confirmation`,
      terms: (source) =>
        `Refusing to delete 1 terms and conditions version that the tenant holds and the ${source} lacks (0.2) without confirmation`,
      themes: (source) =>
        `Refusing to delete 2 themes that the tenant holds and the ${source} lacks (alpha/Matrix, bravo/Oracle) without confirmation`,
      servers: (source) =>
        `Refusing to delete 1 connector server definition that the tenant holds and the ${source} lacks (client rcsB) without confirmation`,
      assignments: (source) =>
        `Refusing to delete 1 privilege assignment that the tenant holds and the ${source} lacks (adminB) without confirmation`,
      privileges: (source) =>
        `Refusing to delete 1 organization privilege that the tenant holds and the ${source} lacks (delete) without confirmation`,
    };

    describe.each([
      [
        'kba',
        'kba',
        KBA_FILE,
        kba('1'),
        kba('1', '2', '3'),
        'PUT config/selfservice.kba',
        'deleted (only on the tenant): 2',
      ],
      [
        'terms-and-conditions',
        'terms',
        TERMS_FILE,
        terms('0.1'),
        terms('0.1', '0.2', '0.3'),
        'PUT config/selfservice.terms',
        'deleted (only on the tenant): 0.2',
      ],
      [
        'connector-servers',
        'servers',
        SERVERS_FILE,
        servers('rcsA'),
        servers('rcsA', 'rcsB', 'rcsC'),
        `PUT config/${SERVERS_ID}`,
        'deleted (only on the tenant): client rcsB',
      ],
    ])(
      'config push %s',
      (command, kind, file, lacking, holding, write, plan) => {
        const push = (...args) =>
          run(['config', 'push', command, '-D', '.', ...args]);

        it(
          'without -y refuses and writes nothing',
          async () => {
            put(file, lacking);

            const { code, output } = await push();

            expect(code).toBe(1);
            expect(output).toContain(REFUSAL[kind](`file ${file}`));
            expect(writes()).toEqual([]);
          },
          TIMEOUT
        );

        it(
          '-y writes and reads nothing for the question',
          async () => {
            put(file, lacking);

            const { code } = await push('-y');

            expect(code).toBe(0);
            expect(writes()).toEqual([write]);
            expect(reads()).toEqual([]);
          },
          TIMEOUT
        );

        it(
          '-d shows what would go and writes nothing',
          async () => {
            put(file, lacking);

            const { code, output } = await push('-d');

            expect(code).toBe(0);
            expect(output).toContain(plan);
            expect(output).toContain('Dry run: nothing was sent.');
            expect(writes()).toEqual([]);
          },
          TIMEOUT
        );

        it(
          'a file that holds everything of the tenant asks nothing',
          async () => {
            put(file, holding);

            const { code, output } = await push();

            expect(output).not.toContain('Refusing');
            expect(code).toBe(0);
            expect(writes()).toEqual([write]);
          },
          TIMEOUT
        );

        it.each([[[]], [['-d']]])(
          'a file with the id of another type fails and writes nothing (%j)',
          async (args) => {
            put(file, { ...lacking, _id: 'audit' });

            const { code, output } = await push(...args);

            expect(code).toBe(1);
            expect(output).toContain('does not hold the id of this type');
            expect(writes()).toEqual([]);
          },
          TIMEOUT
        );
      }
    );

    describe('config push org-privileges', () => {
      const tree = (folder = {}) => {
        put(ASSIGNMENTS_FILE, folder.assignments ?? assignments('ownerA'));
        put(ALPHA_FILE, folder.privileges ?? privileges('view'));
      };
      const push = (...args) =>
        run(['config', 'push', 'org-privileges', '-D', '.', ...args]);
      const BOTH = [
        'PUT config/alphaOrgPrivileges',
        'PUT config/privilegeAssignments',
      ];

      it(
        'without -y refuses, names what each file lacks and writes nothing, also with --allow-failures',
        async () => {
          tree();

          const { code, output } = await push('--allow-failures');

          expect(code).toBe(1);
          expect(output).toContain(
            REFUSAL.assignments(`file ${ASSIGNMENTS_FILE}`)
          );
          expect(output).toContain(REFUSAL.privileges(`file ${ALPHA_FILE}`));
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-y writes both and reads nothing for the question',
        async () => {
          tree();

          const { code } = await push('-y');

          expect(code).toBe(0);
          expect(writes().sort()).toEqual(BOTH);
          expect(reads()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-d shows both plans and writes nothing',
        async () => {
          tree();

          const { code, output } = await push('-d');

          expect(code).toBe(0);
          expect(output).toContain('deleted (only on the tenant): adminB');
          expect(output).toContain('deleted (only on the tenant): delete');
          expect(output).toContain('Dry run: nothing was sent.');
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-i asks about the named configuration only',
        async () => {
          tree();

          const { code, output } = await push('-i', 'alphaOrgPrivileges');

          expect(code).toBe(1);
          expect(output).toContain(REFUSAL.privileges(`file ${ALPHA_FILE}`));
          expect(output).not.toContain('adminB');
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'files that hold everything of the tenant ask nothing',
        async () => {
          tree({
            assignments: assignments('ownerA', 'adminB'),
            privileges: privileges('view', 'delete'),
          });

          const { code, output } = await push();

          expect(output).not.toContain('Refusing');
          expect(code).toBe(0);
          expect(writes().sort()).toEqual(BOTH);
        },
        TIMEOUT
      );

      it.each([
        ['that holds no id', 'not an object'],
        ['of another type', { _id: 'audit' }],
      ])(
        '-d fails for a file %s, as the push would, and writes nothing',
        async (_, content) => {
          put(ASSIGNMENTS_FILE, content);

          const { code } = await push('-d');

          expect(code).toBe(1);
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );
    });

    describe('config push all-static', () => {
      const tree = () => {
        put(KBA_FILE, kba('1'));
        put(TERMS_FILE, terms('0.1'));
      };
      const push = (...args) =>
        run(['config', 'push', 'all-static', '-D', '.', ...args]);

      it(
        'without -y refuses before any step writes and names both',
        async () => {
          tree();

          const { code, output } = await push('--allow-failures');

          expect(code).toBe(1);
          expect(output).toContain(REFUSAL.kba(`file ${KBA_FILE}`));
          expect(output).toContain(REFUSAL.terms(`file ${TERMS_FILE}`));
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-y writes both',
        async () => {
          tree();

          const { code } = await push('-y');

          expect(code).toBe(0);
          expect(writes().sort()).toEqual([
            'PUT config/selfservice.kba',
            'PUT config/selfservice.terms',
          ]);
        },
        TIMEOUT
      );

      it(
        '-d shows both plans and writes nothing',
        async () => {
          tree();

          const { code, output } = await push('-d');

          expect(code).toBe(0);
          expect(output).toContain('deleted (only on the tenant): 2');
          expect(output).toContain('deleted (only on the tenant): 0.2');
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );
    });

    describe('config push all-static, connector servers and organization privileges', () => {
      const tree = () => {
        put(SERVERS_FILE, servers('rcsA'));
        put(ASSIGNMENTS_FILE, assignments('ownerA'));
      };
      const push = (...args) =>
        run(['config', 'push', 'all-static', '-D', '.', ...args]);

      it(
        'without -y refuses before any step writes and names both',
        async () => {
          tree();

          const { code, output } = await push();

          expect(code).toBe(1);
          expect(output).toContain(REFUSAL.servers(`file ${SERVERS_FILE}`));
          expect(output).toContain(
            REFUSAL.assignments(`file ${ASSIGNMENTS_FILE}`)
          );
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-d shows both plans and writes nothing',
        async () => {
          tree();

          const { code, output } = await push('-d');

          expect(code).toBe(0);
          expect(output).toContain('deleted (only on the tenant): client rcsB');
          expect(output).toContain('deleted (only on the tenant): adminB');
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-y writes both',
        async () => {
          tree();

          const { code } = await push('-y');

          expect(code).toBe(0);
          expect(writes().sort()).toEqual([
            'PUT config/privilegeAssignments',
            `PUT config/${SERVERS_ID}`,
          ]);
        },
        TIMEOUT
      );
    });

    describe('config import', () => {
      it(
        'an export that lacks a connector server of the tenant is refused before anything is written',
        async () => {
          put('everything.json', {
            meta: {},
            global: { idm: { [SERVERS_ID]: servers('rcsA') } },
            realm: {},
          });

          const { code, output } = await run([
            'config',
            'import',
            '-a',
            '-f',
            'everything.json',
          ]);

          expect(code).toBe(1);
          expect(output).toContain(
            REFUSAL.servers('export file everything.json')
          );
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );
    });

    describe('idm import', () => {
      const all = () =>
        put('all.idm.json', {
          idm: {
            'selfservice.kba': kba('1'),
            'selfservice.terms': terms('0.1'),
            'ui/themerealm': themes({ alpha: ['Zion'] }),
            [SERVERS_ID]: servers('rcsA'),
            privilegeAssignments: assignments('ownerA'),
            alphaOrgPrivileges: privileges('view'),
          },
        });
      const importAll = (...args) =>
        run(['idm', 'import', '-a', '-f', 'all.idm.json', ...args]);

      it(
        'without -y says what it would delete from each and writes nothing',
        async () => {
          all();

          const { code, output } = await importAll('--allow-failures');

          expect(code).toBe(1);
          for (const refusal of Object.values(REFUSAL)) {
            expect(output).toContain(refusal('file all.idm.json'));
          }
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-d shows each plan and writes nothing',
        async () => {
          all();

          const { code, output } = await importAll('-d');

          expect(code).toBe(0);
          expect(output).toContain(
            'deleted (only on the tenant): alpha/Matrix, bravo/Oracle'
          );
          expect(output).toContain('deleted (only on the tenant): 0.2');
          expect(output).toContain('deleted (only on the tenant): 2');
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        '-y writes all of them and reads nothing for the question',
        async () => {
          all();

          const { code } = await importAll('-y');

          expect(code).toBe(0);
          expect(writes().sort()).toEqual([
            'PUT config/alphaOrgPrivileges',
            'PUT config/privilegeAssignments',
            `PUT config/${SERVERS_ID}`,
            'PUT config/selfservice.kba',
            'PUT config/selfservice.terms',
            'PUT config/ui/themerealm',
          ]);
          expect(reads()).toEqual([]);
        },
        TIMEOUT
      );
    });

    describe('config push raw', () => {
      it(
        'a themes file that lacks a theme is refused before anything is written',
        async () => {
          put(
            'raw/openidm/config/ui/themerealm.json',
            themes({ alpha: ['Zion'] })
          );

          const { code, output } = await run([
            'config',
            'push',
            'raw',
            '-D',
            '.',
          ]);

          expect(code).toBe(1);
          expect(output).toContain(
            REFUSAL.themes('file raw/openidm/config/ui/themerealm.json')
          );
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'a themes file that holds every theme asks nothing',
        async () => {
          put(
            'raw/openidm/config/ui/themerealm.json',
            themes({
              alpha: ['Zion', 'Matrix', 'Sentinel'],
              bravo: ['Oracle'],
            })
          );

          const { code } = await run(['config', 'push', 'raw', '-D', '.']);

          expect(code).toBe(0);
          expect(writes()).toEqual(['PUT config/ui/themerealm']);
        },
        TIMEOUT
      );
    });
  }
);
