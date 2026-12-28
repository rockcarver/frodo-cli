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
 * - without a terminal and without -y or --dry-run it refuses, sends nothing at all (not even the steps that come before the
 *   mappings in the order of the push) and exits 1, naming -y and --dry-run;
 * - -y asks nothing and reads nothing for the question: the requests are the ones of a push that never asked;
 * - a tenant that holds nothing that the folder lacks, a tenant without a `sync` configuration, a folder without `sync/mappings`
 *   (the step is skipped) and a tree that uses the application layout (the mappings are written one at a time) ask nothing.
 * - --dry-run (with -y or without) sends no request but reads for ANY step, asks nothing, shows the plan of the mappings step, and
 *   names every other step that a push would run and says that it did not look at them.
 * The terminal side (the plan, n, y) is ConfigManagerPushAllStaticSyncGuard.pty.test.js. The tree is three steps: the audit
 * configuration (before the mappings in the order of the push), the mappings, and the email provider (after them).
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
const EMAIL = { _id: 'external.email', host: 'smtp.example.com' };
const MARKER = 'frodo-config-manager.json';

/** What the requests of a push that wrote the three steps look like, without the login and the reads of the login. */
const THE_THREE_WRITES = [
  'PUT /openidm/config/audit',
  'PUT /openidm/config/sync',
  'PUT /openidm/config/external.email',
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
    /** The deployment that the command is run against: `cloud` (the default), `forgeops` or `classic`. */
    let deployment;

    beforeAll(() => ensureFrodoArtifact());

    beforeEach(() => {
      failRequests = undefined;
      deployment = 'cloud';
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
    /** The folder: the audit configuration, the email provider, and a mapping folder for each name that is given. */
    const tree = (...mappings) => {
      put('audit/audit.json', AUDIT);
      put('email-provider/external.email.json', EMAIL);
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
        // a Cloud tenant logs in with a service account, ForgeOps needs the OAuth2 answers, Classic has no IDM
        journey: deployment === 'cloud' ? 'service-account' : 'password',
        logApiKeys: deployment === 'forgeops' ? [] : undefined,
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
            '-m',
            deployment,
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
              FRODO_USERNAME: 'admin',
              FRODO_PASSWORD: 'secret',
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
      /authenticate|oauth2\/(access_token|authorize)|serverinfo|sessions|environment\/scopes|\/json\/realms\?|_action=logout|managed\/svcacct/.test(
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
        'the refusal names -y and --dry-run, as record 0037 says',
        async () => {
          tree('zionToMatrix');

          const { output } = await push(['matrixToOracle']);

          expect(output).toContain(
            'Pass -y/--yes to delete without asking, or --dry-run to only show what would be deleted.'
          );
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
            'PUT /openidm/config/external.email',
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
          expect(writes()).toContain('PUT /openidm/config/external.email');
        },
        TIMEOUT
      );

      // What the mappings step answers on its own, without the question, is the same on main (fail late: the other steps run):
      // the step is the one failed step, nothing is read for the question, and only the two other steps write.
      const THE_TWO_OTHER_WRITES = [
        'PUT /openidm/config/audit',
        'PUT /openidm/config/external.email',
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

    describe('with --dry-run', () => {
      const CORS = {
        idmCorsConfig: {
          _id: 'servletfilter/cors',
          classPathURLs: [],
          filterClass: 'x',
          urlPatterns: ['/*'],
        },
        corsServiceGlobal: {
          _id: '',
          _type: {
            _id: 'CorsService',
            collection: false,
            name: 'CORS Service',
          },
          enabled: true,
        },
        corsServices: [
          {
            _id: 'c1',
            _type: {
              _id: 'configuration',
              collection: true,
              name: 'Cors Configuration',
            },
            acceptedOrigins: [],
            enabled: false,
          },
        ],
      };
      /** More steps than the audit configuration and the email provider: the cookie domains (Cloud only) and the CORS configuration. */
      const moreSteps = () => {
        put('cookie-domains/cookie-domains.json', { domains: ['example.com'] });
        put('cors/cors-config.json', CORS);
      };
      /** The steps that the closing block names as not looked at. */
      const notLooked = (output) =>
        /Not looked at: (.*)\. A push would run these steps/.exec(output)?.[1];
      // what the closing block says when the mappings step has no plan to show, by the reason
      const NO_STEP_WITH_A_PLAN =
        'No step of this deployment has a plan to show.';
      const SKIPPED =
        'The connector-mappings step is skipped (see the warning above): there is no plan to show.';
      const APPLICATION_LAYOUT =
        'Nothing to show for connector-mappings: this tree keeps the mappings that applications own in their own folders, so a push adds them one at a time and deletes none.';
      const THREE = ['zionToMatrix', 'matrixToOracle', 'oracleToZion'];

      it.each([
        ['without -y', []],
        ['with -y', ['-y']],
      ])(
        'sends no request but a read for any step (%s), asks nothing, shows the plan, and names the steps that it did not look at',
        async (_word, extra) => {
          tree('zionToMatrix');
          moreSteps();

          const { code, output } = await push(THREE, '--dry-run', ...extra);

          expect(code).toBe(0);
          // the one read of the plan, and not one write: not the audit configuration, the CORS configuration, the cookie domains, the KBA or the sync configuration
          expect(requests()).toEqual(['GET /openidm/config/sync']);
          expect(writes()).toEqual([]);
          expect(output).toContain('replaced (in both): zionToMatrix');
          expect(output).toContain('added (only in the folder): none');
          expect(output).toContain(
            'deleted (only on the tenant): matrixToOracle, oracleToZion'
          );
          // the header says what the run is: not the "Importing from" of a push
          expect(output).toContain('Dry run of the push from ');
          expect(output).not.toContain('Importing from');
          expect(output).toContain('Dry run: nothing was sent, by any step.');
          expect(output).toContain(
            'Looked at (see above): connector-mappings.'
          );
          expect(notLooked(output)).toBe(
            'audit, cookie-domains, cors, email-provider'
          );
          expect(output).toContain('the dry run says nothing about them');
          expect(output).not.toContain('Refusing');
          expect(output).not.toContain('Continue?');
          expect(output).not.toContain('Imported from');
        },
        TIMEOUT
      );

      it(
        'says that the ESV placeholders of the files are not checked: only the push does that',
        async () => {
          tree('zionToMatrix');

          const { output } = await push(THREE, '--dry-run');

          expect(output).toContain(
            'The ESV placeholders that the files name are not checked against the ESVs of the tenant: the push does that.'
          );
        },
        TIMEOUT
      );

      it(
        'a tenant without a sync configuration: the plan adds every mapping of the folder, and still nothing is written',
        async () => {
          tree('zionToMatrix');

          const { code, output } = await push(null, '--dry-run');

          expect(code).toBe(0);
          expect(output).toContain('added (only in the folder): zionToMatrix');
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it.each([
        [
          'cloud',
          'audit, cookie-domains, cors, email-provider',
          ['GET /openidm/config/sync'],
        ],
        [
          'forgeops',
          'audit, cors, email-provider',
          ['GET /openidm/config/sync'],
        ],
        // a classic deployment has no IDM: no read of the sync configuration, and no mappings step
        ['classic', 'cors', []],
      ])(
        'on a %s deployment the closing block names exactly the steps that a push would run there (%s)',
        async (type, steps, reads) => {
          deployment = type;
          tree('zionToMatrix');
          moreSteps();

          const { code, output } = await push(THREE, '--dry-run');

          expect(code).toBe(0);
          expect(notLooked(output)).toBe(steps);
          expect(requests()).toEqual(reads);
          if (type === 'classic') expect(output).toContain(NO_STEP_WITH_A_PLAN);
          else expect(output).not.toContain(NO_STEP_WITH_A_PLAN);
        },
        TIMEOUT
      );

      it(
        'a tree in the application layout has nothing to show: no read, no write, and the mappings step is named among the steps that were not looked at',
        async () => {
          tree('zionToMatrix');
          put(MARKER, { applications: 'folders', formatVersion: 1 });
          put('realms/alpha/applications/Zion_HR/application.json', {
            name: 'Zion HR',
            connectorId: 'Entra',
            mappingNames: ['owned'],
          });

          const { code, output } = await push(['matrixToOracle'], '--dry-run');

          expect(code).toBe(0);
          expect(requests()).toEqual([]);
          // one reason, in one clause, and the step stays among the steps that a push would run and that were not looked at
          expect(output).toContain(APPLICATION_LAYOUT);
          expect(output).not.toContain('Looked at');
          expect(notLooked(output)).toBe(
            'audit, connector-mappings, email-provider'
          );
        },
        TIMEOUT
      );

      it(
        'a folder without sync/mappings is skipped with the warning of a push: no read, no write, nothing to show for the mappings step',
        async () => {
          tree();

          const { code, output } = await push(['matrixToOracle'], '--dry-run');

          expect(code).toBe(0);
          expect(requests()).toEqual([]);
          expect(output).toContain(
            "Skipping connector-mappings: 'sync/mappings' not found"
          );
          expect(output).toContain(SKIPPED);
          expect(notLooked(output)).toBe('audit, email-provider');
        },
        TIMEOUT
      );

      it(
        'a tree whose only step is the mappings step: the block says that a push would run no other step',
        async () => {
          put(
            'sync/mappings/zionToMatrix/zionToMatrix.json',
            mapping('zionToMatrix')
          );

          const { code, output } = await push(THREE, '--dry-run');

          expect(code).toBe(0);
          expect(output).toContain(
            'Looked at (see above): connector-mappings.'
          );
          expect(output).toContain('A push would run no other step.');
          expect(output).not.toContain('Not looked at');
          expect(writes()).toEqual([]);
        },
        TIMEOUT
      );

      it(
        'a folder that fails a check of the push fails the dry run with the words of the push, exit 1, and nothing is written; --allow-failures keeps the exit code at 0 as in a push',
        async () => {
          tree('zionToMatrix');
          put('sync/mappings/bad/bad.json', '{ not json');
          const words = [
            'cannot be used (the push would fail and send nothing): sync/mappings/bad/bad.json',
            'Error parsing JSON from sync/mappings/bad/bad.json',
            'Nothing was sent: the sync configuration is replaced only when every folder of the file set can be used',
            '1 of 1 step failed:\n  - connector-mappings',
          ];

          const dry = await push(THREE, '--dry-run');
          const dryRequests = requests();
          fakeAm.stop();
          fs.rmSync(record, { force: true });
          const allowed = await push(THREE, '--dry-run', '--allow-failures');
          fakeAm.stop();
          fs.rmSync(record, { force: true });
          const real = await push(THREE, '-y');

          expect(dry.code).toBe(1);
          expect(allowed.code).toBe(0);
          expect(dryRequests).toEqual(['GET /openidm/config/sync']);
          for (const line of words) expect(dry.output).toContain(line);
          // the words of the folder check are the words of the push
          for (const line of words.slice(1, 3)) {
            expect(real.output).toContain(line);
          }
          expect(dry.output).toContain(
            'Dry run: nothing was sent, by any step.'
          );
          // the check failed: the block says so, and does not say that the step was looked at
          expect(dry.output).toContain(
            'The check of connector-mappings failed (see above).'
          );
          expect(dry.output).not.toContain('Looked at');
        },
        TIMEOUT
      );

      it.each([
        ['without', [], 1],
        ['with', ['--allow-failures'], 0],
      ])(
        'a file named sync/mappings fails the step %s --allow-failures with the words of the push, and nothing is written',
        async (_word, extra, exitCode) => {
          tree();
          put('sync/mappings', 'just a file');
          const words = [
            "Error importing connector mappings\nError listing the folder sync/mappings\n  The path 'sync/mappings' is a file, not a directory.",
          ];

          const { code, output } = await push(THREE, '--dry-run', ...extra);
          const dryWrites = writes();
          fakeAm.stop();
          fs.rmSync(record, { force: true });
          const real = await push(THREE, '-y', ...extra);

          expect(code).toBe(exitCode);
          expect(real.code).toBe(exitCode);
          expect(dryWrites).toEqual([]);
          for (const line of words) {
            expect(output).toContain(line);
            // the words of the dry run are the words of the push
            expect(real.output).toContain(line);
          }
          // the check failed: the block says so, and the step is not one of the steps that were not looked at
          expect(output).toContain(
            'The check of connector-mappings failed (see above).'
          );
          expect(output).not.toContain('Looked at');
          expect(notLooked(output)).toBe('audit, email-provider');
          expect(output).toContain(
            '1 of 1 step failed:\n  - connector-mappings'
          );
        },
        TIMEOUT
      );

      it.each([
        ['without', [], 1],
        ['with', ['--allow-failures'], 0],
      ])(
        'application folders that cannot be read fail the dry run %s --allow-failures with the words of the push, and nothing is sent',
        async (_word, extra, exitCode) => {
          tree('zionToMatrix');
          put(MARKER, { applications: 'folders', formatVersion: 1 });
          put(
            'realms/alpha/applications/Broken/application.json',
            '{ not json'
          );
          const words = [
            'Error importing mappings from files\nCannot read the application folders of the tree: realms/alpha/applications/Broken',
          ];

          const { code, output } = await push(THREE, '--dry-run', ...extra);
          const dryRequests = requests();
          fakeAm.stop();
          fs.rmSync(record, { force: true });
          const real = await push(THREE, '-y', ...extra);

          expect(code).toBe(exitCode);
          // the push of the same tree fails the same step, with the same words
          expect(real.code).toBe(exitCode);
          for (const line of words) {
            expect(output).toContain(line);
            expect(real.output).toContain(line);
          }
          // nothing is read, nothing is written, and the block does not say that the step was looked at
          expect(dryRequests).toEqual([]);
          expect(output).toContain(
            'The check of connector-mappings failed (see above).'
          );
          expect(output).not.toContain('Looked at');
          expect(output).toContain(
            '1 of 1 step failed:\n  - connector-mappings'
          );
        },
        TIMEOUT
      );

      it(
        'the read of the sync configuration that fails fails the dry run, and nothing is written',
        async () => {
          tree('zionToMatrix');
          failRequests = [{ method: 'GET', path: '/openidm/config/sync' }];

          const { code, output } = await push(THREE, '--dry-run');

          expect(code).toBe(1);
          expect(output).toContain('Error reading the mappings of the tenant');
          expect(writes()).toEqual([]);
          // no plan was shown: the block does not say that the step was looked at
          expect(output).toContain(
            'The check of connector-mappings failed (see above).'
          );
          expect(output).not.toContain('Looked at');
        },
        TIMEOUT
      );

      it(
        'checks the tree first, as a push does: a folder with nothing to push is one error, and no request but the login goes out',
        async () => {
          const { code, output } = await push(THREE, '--dry-run');

          expect(code).toBe(1);
          expect(output).toContain(
            'Nothing to push: none of the static configuration folders was found'
          );
          expect(requests()).toEqual([]);
          expect(output).not.toContain('Dry run: nothing was sent');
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
        expect(flat).toContain('It asks before the first step writes');
        expect(flat).toContain('deletes the mappings that the folder lacks');
        expect(flat).toContain(
          'deletes the managed object types that the folder lacks'
        );
        expect(flat).toContain('-y goes ahead without asking');
        expect(flat).not.toContain('It has no --dry-run');
        expect(flat).toContain('-d, --dry-run');
        expect(flat).toContain('Send nothing for any step, and ask nothing');
        expect(flat).toContain('it is not a dry run of those');
        expect(flat).toContain(
          'are not checked against the ESVs of the tenant, for any step: only the push does that'
        );
      });
    });
  }
);
