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
 * A saved `dryRun: true` for `frodo config push all-static` is applied on a terminal
 * (https://github.com/rockcarver/frodo-cli/issues/1673, the check that was written for
 * https://github.com/rockcarver/frodo-cli/issues/1668 and not committed): the run shows the plan, asks nothing and
 * sends one read and no write, also when the file holds a `yes` too, which is never applied. A saved `yes` alone does
 * not answer the question of the push: the plan, then the question, and nothing is sent before the answer. The store
 * file is written by hand, as an older version or a person leaves it; the run reads it on a real terminal. The question
 * is the one of
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md
 * (a command that can delete more than the one object it names asks first), and a saved default cannot give the consent
 * of https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0047-the-interactive-prompting-framework-never-changes-a-complete-command-line-and-is-invisible-when-it-is-off.md.
 * The request log of the fake tenant is the proof of what was sent. The commands run `dist/`: build with `npx tsdown` first.
 * The same tenant and folder without a store file are ConfigManagerPushAllStaticSyncGuard.pty.test.js.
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

suite('a saved default of push all-static on a terminal', () => {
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

  const STORE_KEY = 'frodo config push all-static';
  const poison = (entries) => {
    const file = path.join(home, '.frodo', 'Defaults.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ [STORE_KEY]: entries }));
  };
  const THE_TENANT = {
    tenant: ['zionToMatrix', 'matrixToOracle', 'oracleToZion'],
    folder: ['zionToMatrix'],
  };
  const PLAN = [
    'replaced (in both): zionToMatrix',
    'added (only in the folder): none',
    'deleted (only on the tenant): matrixToOracle, oracleToZion',
  ];

  test.each([
    ['dryRun', { dryRun: true }],
    ['dryRun and yes', { dryRun: true, yes: true }],
    ['yes and dryRun, in the other order', { yes: true, dryRun: true }],
  ])(
    'a store file that holds %s: the plan, no question, one read and not one write',
    async (_name, entries) => {
      poison(entries);
      const result = await run(THE_TENANT, finish);
      expect(result.exitCode).toBe(0);
      expect(result.plainOutput).not.toContain(QUESTION);
      for (const line of PLAN) expect(result.plainOutput).toContain(line);
      expect(result.plainOutput).toContain(
        'Dry run: nothing was sent, by any step.'
      );
      expect(requests()).toEqual(['GET /openidm/config/sync']);
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'a store file that holds yes alone does not answer the question: the plan, then the question, and n sends nothing and exits 1',
    async () => {
      poison({ yes: true });
      const result = await run(THE_TENANT, answer('n'));
      const plain = result.plainOutput;
      expect(result.exitCode).toBe(1);
      for (const line of PLAN) {
        expect(plain).toContain(line);
        expect(plain.indexOf(line)).toBeLessThan(plain.indexOf(QUESTION));
      }
      expect(plain).toContain('Delete aborted.');
      expect(plain).toContain('Nothing was sent.');
      expect(requests()).toEqual(['GET /openidm/config/sync']);
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'a store file that holds yes alone: y sends the three writes after the answer, and the one write of the sync configuration holds the mappings of the folder only',
    async () => {
      poison({ yes: true });
      const result = await run(THE_TENANT, answer('y'));
      expect(result.exitCode).toBe(0);
      expect(result.plainOutput).toContain(QUESTION);
      expect(requests()).toEqual([
        'GET /openidm/config/sync',
        ...THE_THREE_WRITES,
      ]);
      expect(syncWrites()).toEqual([['zionToMatrix']]);
    },
    TIMEOUT
  );
});
