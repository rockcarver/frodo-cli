import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `frodo config push all-static` on a real terminal against a fake tenant. The `connector-mappings` step replaces the `sync`
 * configuration of the tenant and so deletes the mappings that the folder lacks, and a command that can delete more than the one
 * object it names asks first
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md).
 * The run asks BEFORE the first step writes (the audit configuration comes before the mappings in the order of the push), so:
 * - the plan is shown before the question, and the question names the mappings that would be deleted;
 * - a "no" sends nothing at all, from any step, and exits 1;
 * - a "yes" runs every step, and the one write of the `sync` configuration holds the mappings of the folder only;
 * - a tenant that holds nothing that the folder lacks asks nothing, and so does -y, which does not even read the configuration;
 * - --dry-run asks nothing on a terminal, whatever the tenant holds and with or without -y, and sends no request but a read.
 * The cases without a terminal are ConfigManagerPushAllStaticSyncGuard.test.js. The request log of the fake tenant is the proof
 * of what was sent. The commands run `dist/`: build with `npx tsdown` first.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

const TIMEOUT = 120000;
const noCredentials = {
  FRODO_HOST: '',
  FRODO_REALM: '',
  FRODO_USERNAME: '',
  FRODO_PASSWORD: '',
  FRODO_SA_ID: '',
  FRODO_SA_JWK: '',
  FRODO_CREDENTIAL: '',
  FRODO_NO_PROMPT: '',
  NO_COLOR: '__FRODO_PTY_DELETE__',
};
const waitFor = (regex) => ({ type: 'wait_plain', regex, timeoutMs: 30000 });
const settle = { type: 'sleep', ms: 500 };
const finish = [
  { type: 'wait_exit', timeoutMs: 30000 },
  { type: 'sleep', ms: 300 },
];
const answer = (letter) => [
  waitFor('Continue\\?'),
  settle,
  { type: 'send', text: letter },
  { type: 'key', name: 'enter' },
  ...finish,
];

const mapping = (name) => ({
  name,
  source: 'managed/alpha_user',
  target: `system/${name}/account`,
});
const files = (mappings) => ({
  'audit/audit.json': JSON.stringify({ _id: 'audit', auditServiceConfig: {} }),
  'kba/selfservice.kba.json': JSON.stringify({
    _id: 'selfservice.kba',
    minimumAnswersToDefine: 1,
    questions: { 1: { en: 'q' } },
  }),
  ...Object.fromEntries(
    mappings.map((name) => [
      `sync/mappings/${name}/${name}.json`,
      `${JSON.stringify(mapping(name), null, 2)}\n`,
    ])
  ),
});

suite(
  'push all-static asks before it replaces the sync configuration, on a terminal',
  () => {
    let home;
    let work;
    let recordPath;
    let fakeAm;
    let jwk;

    beforeAll(() => {
      ensureFrodoArtifact();
      jwk = JSON.stringify(
        generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
          format: 'jwk',
        })
      );
    });

    beforeEach(() => {
      home = createShellTestHome();
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-all-static-work-'));
      recordPath = path.join(home, 'requests.jsonl');
    });

    afterEach(() => {
      fakeAm?.stop();
      removeShellTestHome(home);
      fs.rmSync(work, { recursive: true, force: true });
    });

    /** Starts the tenant with these mappings, puts the tree of these mappings in the working directory and runs the command. */
    const run = async ({ tenant, folder, args = [] }, actions) => {
      fakeAm = await startFakeAm({
        recordPath,
        journey: 'service-account',
        acceptWrites: true,
        emptyCollections: true,
        idmEntities: { sync: { _id: 'sync', mappings: tenant.map(mapping) } },
      });
      for (const [file, text] of Object.entries(files(folder))) {
        fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
        fs.writeFileSync(path.join(work, file), text);
      }
      return runShellScenario({
        homeDir: home,
        allowPrompting: true,
        cwd: work,
        env: {
          ...noCredentials,
          FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
          FRODO_SA_ID: 'test-account',
          FRODO_SA_JWK: jwk,
        },
        args: [
          'config',
          'push',
          'all-static',
          '-D',
          work,
          ...args,
          `http://127.0.0.1:${fakeAm.port}/am`,
          'alpha',
          '--type',
          'cloud',
        ],
        actions,
      });
    };
    const isLogin = ({ url }) =>
      /authenticate|oauth2\/(access_token|authorize)|serverinfo|sessions|environment\/scopes|\/json\/realms\?|_action=logout|managed\/svcacct/.test(
        url
      );
    /** The requests after the login, as `METHOD /path`. */
    const requests = () =>
      readRequests(recordPath)
        .filter((request) => !isLogin(request))
        .map(
          ({ method, url }) =>
            `${method} ${url.split('?')[0].replace(/^.*?(?=\/openidm\/)/, '')}`
        );
    const writes = () => requests().filter((line) => !line.startsWith('GET '));
    const syncWrites = () =>
      readRequests(recordPath)
        .filter(
          ({ method, url }) =>
            method === 'PUT' && url.includes('/openidm/config/sync')
        )
        .map(({ body }) => JSON.parse(body).mappings.map(({ name }) => name));

    const QUESTION = 'Continue?';
    const THE_THREE_WRITES = [
      'PUT /openidm/config/audit',
      'PUT /openidm/config/sync',
      'PUT /openidm/config/selfservice.kba',
    ];

    test(
      'the plan is shown before the question, and n sends nothing at all, from any step, and exits 1',
      async () => {
        const result = await run(
          {
            tenant: ['zionToMatrix', 'matrixToOracle', 'oracleToZion'],
            folder: ['zionToMatrix'],
          },
          answer('n')
        );
        const plain = result.plainOutput;
        expect(result.exitCode).toBe(1);
        for (const line of [
          'replaced (in both): zionToMatrix',
          'added (only in the folder): none',
          'deleted (only on the tenant): matrixToOracle, oracleToZion',
        ]) {
          expect(plain).toContain(line);
          expect(plain.indexOf(line)).toBeLessThan(plain.indexOf(QUESTION));
        }
        expect(plain).toContain('Delete aborted.');
        expect(plain).toContain('Nothing was sent.');
        // the audit configuration comes before the mappings in the order of the push: it was not written either
        expect(requests()).toEqual(['GET /openidm/config/sync']);
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'y runs every step, and the one write of the sync configuration holds the mappings of the folder only',
      async () => {
        const result = await run(
          {
            tenant: ['zionToMatrix', 'matrixToOracle', 'oracleToZion'],
            folder: ['zionToMatrix'],
          },
          answer('y')
        );
        expect(result.exitCode).toBe(0);
        expect(requests()).toEqual([
          'GET /openidm/config/sync',
          ...THE_THREE_WRITES,
        ]);
        expect(syncWrites()).toEqual([['zionToMatrix']]);
      },
      TIMEOUT
    );

    test(
      'a folder that holds every mapping of the tenant, and one more, asks nothing',
      async () => {
        const result = await run(
          {
            tenant: ['zionToMatrix'],
            folder: ['zionToMatrix', 'matrixToOracle'],
          },
          finish
        );
        expect(result.exitCode).toBe(0);
        expect(result.plainOutput).not.toContain(QUESTION);
        expect(writes()).toEqual(THE_THREE_WRITES);
        expect(syncWrites()).toEqual([['matrixToOracle', 'zionToMatrix']]);
      },
      TIMEOUT
    );

    test.each([
      ['without -y', []],
      ['with -y', ['-y']],
    ])(
      '--dry-run asks nothing on a terminal (%s) although the tenant holds mappings that the folder lacks: the plan, a read, and not one write',
      async (_word, extra) => {
        const result = await run(
          {
            tenant: ['zionToMatrix', 'matrixToOracle', 'oracleToZion'],
            folder: ['zionToMatrix'],
            args: ['--dry-run', ...extra],
          },
          finish
        );
        expect(result.exitCode).toBe(0);
        expect(result.plainOutput).not.toContain(QUESTION);
        expect(result.plainOutput).toContain(
          'deleted (only on the tenant): matrixToOracle, oracleToZion'
        );
        expect(result.plainOutput).toContain(
          'Dry run: nothing was sent, by any step.'
        );
        expect(requests()).toEqual(['GET /openidm/config/sync']);
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      '-y asks nothing on a terminal and reads nothing for the question: the three writes, and the configuration is replaced',
      async () => {
        const result = await run(
          {
            tenant: ['zionToMatrix', 'matrixToOracle', 'oracleToZion'],
            folder: ['zionToMatrix'],
            args: ['-y'],
          },
          finish
        );
        expect(result.exitCode).toBe(0);
        expect(result.plainOutput).not.toContain(QUESTION);
        expect(requests()).toEqual(THE_THREE_WRITES);
        expect(syncWrites()).toEqual([['zionToMatrix']]);
      },
      TIMEOUT
    );
  }
);
