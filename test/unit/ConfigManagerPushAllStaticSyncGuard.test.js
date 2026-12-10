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
 * `frodo config push all-static` and the `sync` configuration of the tenant, the REAL CLI of this checkout against a fake AM
 * (test/utils/FakeAm.mjs, in a separate process), with no terminal. The `connector-mappings` step replaces the `sync` configuration
 * and so deletes the mappings that the folder lacks, and a command that can delete more than the one object it names asks first
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md).
 * The run asks BEFORE the first step writes, so that a refusal leaves the tenant as it was:
 * - without a terminal and without -y it refuses, sends nothing at all (not even the steps that come before the mappings in the
 *   order of the push) and exits 1, naming -y and not --dry-run (the command has none);
 * - -y asks nothing and reads nothing for the question: the requests are the ones of a push that never asked;
 * - a tenant that holds nothing that the folder lacks, a tenant without a `sync` configuration, a folder without `sync/mappings`
 *   (the step is skipped) and a tree that uses the application layout (the mappings are written one at a time) ask nothing.
 * The terminal side (the plan, n, y) is ConfigManagerPushAllStaticSyncGuard.pty.test.js. The tree is three steps: the audit
 * configuration (before the mappings in the order of the push), the mappings, and the KBA (after them).
 *
 * No tenant, no secrets, no master key, no terminal. Skipped on Windows: the CLI binary shim is a shell script.
 */
const suite = process.platform === 'win32' ? describe.skip : describe;

const TIMEOUT = 120000;
const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const serviceAccountJwk = JSON.stringify(privateKey.export({ format: 'jwk' }));

const mapping = (name) => ({
  name,
  source: 'managed/alpha_user',
  target: `system/${name}/account`,
});
const AUDIT = { _id: 'audit', auditServiceConfig: {} };
const KBA = {
  _id: 'selfservice.kba',
  minimumAnswersToDefine: 1,
  questions: { 1: { en: 'q' } },
};
const MARKER = 'frodo-config-manager.json';

/** What the requests of a push that wrote the three steps look like, without the login and the reads of the login. */
const THE_THREE_WRITES = [
  'PUT /openidm/config/audit',
  'PUT /openidm/config/sync',
  'PUT /openidm/config/selfservice.kba',
];

suite(
  'push all-static asks before it replaces the sync configuration (fake tenant, no terminal)',
  () => {
    let home;
    let work;
    let record;
    let fakeAm;
    /** The requests that the fake tenant answers with an error, for the test that needs one. */
    let failRequests;

    beforeAll(() => ensureFrodoArtifact());

    beforeEach(() => {
      failRequests = undefined;
      home = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-sync-guard-home-'));
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-sync-guard-work-'));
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
    /** The folder: the audit configuration, the KBA, and a mapping folder for each name that is given. */
    const tree = (...mappings) => {
      put('audit/audit.json', AUDIT);
      put('kba/selfservice.kba.json', KBA);
      for (const name of mappings) {
        put(`sync/mappings/${name}/${name}.json`, mapping(name));
      }
    };

    /**
     * Starts the fake tenant, which takes every write and holds these mappings in its `sync` configuration (`null`: it has none,
     * and answers 404), and runs the command against it.
     */
    async function push(held, ...more) {
      fakeAm = await startFakeAm({
        journey: 'service-account',
        recordPath: record,
        acceptWrites: true,
        emptyCollections: true,
        idmEntities:
          held === null
            ? {}
            : { sync: { _id: 'sync', mappings: held.map(mapping) } },
        ...(failRequests ? { failRequests } : {}),
      });
      return new Promise((resolve, reject) => {
        const child = cp.spawn(
          binaryPath,
          [
            'config',
            'push',
            'all-static',
            '-D',
            work,
            ...more,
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

    const isLogin = ({ url }) =>
      /authenticate|oauth2\/access_token|serverinfo|sessions|environment\/scopes|\/json\/realms\?|_action=logout|managed\/svcacct/.test(
        url
      );
    /** The requests after the login, as `METHOD /path`, in the order they were sent. */
    const requests = () =>
      readRequests(record)
        .filter((request) => !isLogin(request))
        .map(
          ({ method, url }) =>
            `${method} ${url.split('?')[0].replace(/^.*?(?=\/openidm\/)/, '')}`
        );
    const writes = () => requests().filter((line) => !line.startsWith('GET '));
    /** The mappings that the one write of the `sync` configuration holds. */
    const syncBodies = () =>
      readRequests(record)
        .filter(
          ({ method, url }) =>
            method === 'PUT' && url.includes('/openidm/config/sync')
        )
        .map(({ body }) => JSON.parse(body).mappings.map(({ name }) => name));

    describe('without a terminal and without -y', () => {
      it(
        'a tenant that holds mappings that the folder lacks: refused, exit 1, one read, and no write of any step, the audit configuration before the mappings included',
        async () => {
          tree('zionToMatrix');

          const { code, output } = await push([
            'zionToMatrix',
            'matrixToOracle',
            'oracleToZion',
          ]);

          expect(code).toBe(1);
          // the one request that the question needs, and nothing else: no step wrote
          expect(requests()).toEqual(['GET /openidm/config/sync']);
          expect(writes()).toEqual([]);
          expect(output).toContain('Refusing to delete 2 connector mappings');
          expect(output).toContain('(matrixToOracle, oracleToZion)');
          expect(output).toContain('Nothing was sent.');
          expect(output).not.toContain('Imported from');
        },
        TIMEOUT
      );

      it(
        'a folder of two mappings and a tenant that holds one more: refused, one read, no write, the one mapping that would be deleted named',
        async () => {
          tree('zionToMatrix', 'matrixToOracle');

          const { code, output } = await push([
            'zionToMatrix',
            'matrixToOracle',
            'oracleToZion',
          ]);

          expect(code).toBe(1);
          expect(requests()).toEqual(['GET /openidm/config/sync']);
          expect(output).toContain('Refusing to delete 1 connector mapping ');
          expect(output).toContain('(oracleToZion)');
        },
        TIMEOUT
      );

      it(
        'the refusal names -y and does not name --dry-run: the command has none',
        async () => {
          tree('zionToMatrix');

          const { output } = await push(['matrixToOracle']);

          expect(output).toContain('Pass -y/--yes to delete without asking.');
          expect(output).not.toContain('--dry-run');
        },
        TIMEOUT
      );

      it(
        'the refusal also stops the metadata step, which comes before the mappings in the order of the push',
        async () => {
          tree('zionToMatrix');

          const { code } = await push(
            ['matrixToOracle'],
            '-M.pushedAt',
            '2026-11-26T00:00:00Z'
          );

          expect(code).toBe(1);
          expect(writes()).toEqual([]);
          expect(JSON.stringify(readRequests(record))).not.toContain(
            'custom-config.metadata'
          );
        },
        TIMEOUT
      );

      it(
        '--allow-failures does not turn the refusal into a success: it is not a failed step',
        async () => {
          tree('zionToMatrix');

          const { code, output } = await push(
            ['matrixToOracle'],
            '--allow-failures'
          );

          expect(code).toBe(1);
          expect(writes()).toEqual([]);
          expect(output).toContain('Refusing to delete 1 connector mapping ');
          expect(output).not.toContain('The exit code stays 0');
        },
        TIMEOUT
      );

      it(
        'a read of the sync configuration that fails refuses the push too: the reason is printed, exit 1, and no step writes',
        async () => {
          tree('zionToMatrix');
          failRequests = [{ method: 'GET', path: '/openidm/config/sync' }];

          const { code, output } = await push(['zionToMatrix']);

          expect(code).toBe(1);
          expect(output).toContain('Error reading the mappings of the tenant');
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'a tenant that holds only mappings that the folder also holds: no question, the one read, every step writes',
        async () => {
          tree('zionToMatrix', 'matrixToOracle');

          const { code, output } = await push(['zionToMatrix']);

          expect(code).toBe(0);
          expect(output).not.toContain('Refusing');
          expect(requests()).toEqual([
            'GET /openidm/config/sync',
            ...THE_THREE_WRITES,
          ]);
          // the mappings go in the order of the folder names
          expect(syncBodies()).toEqual([['matrixToOracle', 'zionToMatrix']]);
        },
        TIMEOUT
      );

      it(
        'a tenant whose sync configuration holds no mapping asks nothing',
        async () => {
          tree('zionToMatrix');

          const { code } = await push([]);

          expect(code).toBe(0);
          expect(requests()).toEqual([
            'GET /openidm/config/sync',
            ...THE_THREE_WRITES,
          ]);
        },
        TIMEOUT
      );

      it(
        'a tenant that has no sync configuration (the read answers 404) asks nothing',
        async () => {
          tree('zionToMatrix');

          const { code, output } = await push(null);

          expect(code).toBe(0);
          expect(output).not.toContain('Refusing');
          expect(requests()).toEqual([
            'GET /openidm/config/sync',
            ...THE_THREE_WRITES,
          ]);
        },
        TIMEOUT
      );

      it(
        'a folder without sync/mappings skips the step and asks nothing, whatever the tenant holds, and reads nothing for it',
        async () => {
          tree();

          const { code, output } = await push([
            'matrixToOracle',
            'oracleToZion',
          ]);

          expect(code).toBe(0);
          expect(output).toContain(
            "Skipping connector-mappings: 'sync/mappings' not found"
          );
          expect(output).not.toContain('Refusing');
          expect(requests()).toEqual([
            'PUT /openidm/config/audit',
            'PUT /openidm/config/selfservice.kba',
          ]);
        },
        TIMEOUT
      );

      it(
        'a tree that uses the application layout writes the mappings one at a time and deletes none: it asks nothing',
        async () => {
          tree('zionToMatrix');
          put(MARKER, { applications: 'folders', formatVersion: 1 });
          put('realms/alpha/applications/Zion_HR/application.json', {
            name: 'Zion HR',
            connectorId: 'Entra',
            mappingNames: ['owned'],
          });

          const { code, output } = await push(['matrixToOracle']);

          expect(code).toBe(0);
          expect(output).not.toContain('Refusing');
          // the mapping that the tenant holds stays, and the one of the folder is added to it
          expect(syncBodies()).toEqual([['matrixToOracle', 'zionToMatrix']]);
          expect(writes()).toContain('PUT /openidm/config/audit');
          expect(writes()).toContain('PUT /openidm/config/selfservice.kba');
        },
        TIMEOUT
      );

      // What the mappings step answers on its own, without the question, is the same on main (fail late: the other steps run):
      // the step is the one failed step, nothing is read for the question, and only the two other steps write.
      const THE_TWO_OTHER_WRITES = [
        'PUT /openidm/config/audit',
        'PUT /openidm/config/selfservice.kba',
      ];

      it.each([
        ['without', [], 1],
        ['with', ['--allow-failures'], 0],
      ])(
        'a file named sync/mappings cannot be listed, so the step fails by itself and the question is not asked (%s --allow-failures): the other steps write, no read',
        async (_word, extra, exitCode) => {
          tree();
          put('sync/mappings', 'just a file');

          const { code, output } = await push(
            ['matrixToOracle', 'oracleToZion'],
            ...extra
          );

          expect(code).toBe(exitCode);
          expect(output).not.toContain('Refusing');
          expect(output).toContain('Error listing the folder sync/mappings');
          expect(output).toContain(
            '1 of 3 steps failed:\n  - connector-mappings'
          );
          expect(output).not.toContain('Error importing all-static');
          expect(requests()).toEqual(THE_TWO_OTHER_WRITES);
        },
        TIMEOUT
      );

      it(
        'application folders that cannot be read are the failure of the step alone: no question, the other steps write',
        async () => {
          tree('zionToMatrix');
          put(MARKER, { applications: 'folders', formatVersion: 1 });
          put(
            'realms/alpha/applications/Broken/application.json',
            '{ not json'
          );

          const { code, output } = await push([
            'matrixToOracle',
            'oracleToZion',
          ]);

          expect(code).toBe(1);
          expect(output).not.toContain('Refusing');
          expect(output).toContain(
            'Cannot read the application folders of the tree'
          );
          expect(output).toContain(
            '1 of 3 steps failed:\n  - connector-mappings'
          );
          expect(requests()).toEqual(THE_TWO_OTHER_WRITES);
        },
        TIMEOUT
      );

      it(
        'a folder sync/mappings that holds no mapping folder asks nothing: the step refuses the empty list by itself and deletes nothing, and the other steps write',
        async () => {
          tree();
          fs.mkdirSync(path.join(work, 'sync/mappings'), { recursive: true });

          const { code, output } = await push([
            'matrixToOracle',
            'oracleToZion',
          ]);

          expect(code).toBe(1);
          expect(output).not.toContain('Refusing');
          expect(output).toContain(
            'Nothing was sent: the file set holds no mapping'
          );
          expect(output).toContain(
            '1 of 3 steps failed:\n  - connector-mappings'
          );
          expect(requests()).toEqual(THE_TWO_OTHER_WRITES);
        },
        TIMEOUT
      );
    });

    describe('with -y', () => {
      it(
        'asks nothing and reads nothing for the question: the requests are the three writes, and the tenant is replaced with the mappings of the folder',
        async () => {
          tree('zionToMatrix');

          const { code, output } = await push(
            ['zionToMatrix', 'matrixToOracle', 'oracleToZion'],
            '-y'
          );

          expect(code).toBe(0);
          expect(output).not.toContain('Refusing');
          expect(requests()).toEqual(THE_THREE_WRITES);
          expect(syncBodies()).toEqual([['zionToMatrix']]);
        },
        TIMEOUT
      );

      it(
        'goes ahead although the read of the sync configuration would fail: -y does not read it',
        async () => {
          tree('zionToMatrix');
          failRequests = [{ method: 'GET', path: '/openidm/config/sync' }];

          const { code } = await push(['zionToMatrix'], '-y');

          expect(code).toBe(0);
          expect(requests()).toEqual(THE_THREE_WRITES);
        },
        TIMEOUT
      );

      it(
        'sends the same requests as a push that was never asked: only the read of the question is missing',
        async () => {
          tree('zionToMatrix');
          // a tenant that holds nothing that the folder lacks: the push is not asked, and reads the configuration for it
          const asked = await push(['zionToMatrix']);
          const unasked = requests();
          fakeAm.stop();
          fs.rmSync(record, { force: true });

          const yes = await push(['zionToMatrix'], '--yes');

          expect(asked.code).toBe(0);
          expect(yes.code).toBe(0);
          expect(unasked).toEqual([
            'GET /openidm/config/sync',
            ...THE_THREE_WRITES,
          ]);
          expect(requests()).toEqual(THE_THREE_WRITES);
        },
        TIMEOUT
      );
    });

    describe('options', () => {
      it.each(['-d', '--dry-run'])(
        '%s is an unknown option: the command has no dry run, and nothing is sent',
        async (option) => {
          tree('zionToMatrix');

          const { code, output } = await push(['matrixToOracle'], option);

          expect(code).not.toBe(0);
          expect(output).toContain(`unknown option '${option}'`);
          expect(requests()).toEqual([]);
        },
        TIMEOUT
      );
    });

    describe('the help', () => {
      let help;
      beforeAll(async () => {
        const helpHome = fs.mkdtempSync(
          path.join(os.tmpdir(), 'frodo-sync-guard-help-')
        );
        try {
          help = await new Promise((resolve, reject) =>
            cp.execFile(
              binaryPath,
              ['config', 'push', 'all-static', '-hhh'],
              {
                env: {
                  ...process.env,
                  HOME: helpHome,
                  USERPROFILE: helpHome,
                  FRODO_NO_UPDATE_CHECK: '1',
                  NO_COLOR: '1',
                },
              },
              (error, out) => (error ? reject(error) : resolve(out))
            )
          );
        } finally {
          fs.rmSync(helpHome, { recursive: true, force: true });
        }
      });

      it('no longer says that the command asks no question, and says what is asked, when, and what -y does', () => {
        const flat = help.replace(/\s+/g, ' ');

        expect(flat).not.toContain('asks no question');
        expect(flat).toContain('-y, --yes');
        expect(flat).toContain(
          'It asks one question, before the first step writes'
        );
        expect(flat).toContain('deletes the mappings that the folder lacks');
        expect(flat).toContain('-y goes ahead without asking');
        expect(flat).toContain('It has no --dry-run');
      });
    });
  }
);
