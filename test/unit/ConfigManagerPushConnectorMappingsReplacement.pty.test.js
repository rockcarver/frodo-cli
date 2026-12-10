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
 * `frodo config push connector-mappings` of all the mappings on a real terminal against a fake tenant. A push of all the
 * mappings replaces the `sync` configuration of the tenant, so it deletes the mappings that the folder lacks, and a command
 * that can delete more than the one object it names asks first
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md).
 * What the question is, and when it is not asked, is pinned here:
 * - the mappings that would be replaced, added and deleted are shown BEFORE the question, and the question names the ones that
 *   would be deleted;
 * - a "no" sends nothing and exits 1, a "yes" sends the one replacement;
 * - a folder that holds every mapping that the tenant holds asks nothing;
 * - `--dry-run` shows what would be replaced and deletes nothing, without a question.
 * The cases without a terminal (the refusal, `-y`) are rows of ConfigManagerConnectorSideFakeTenant.test.js. The request log
 * of the fake tenant is the proof of what was sent. The commands run `dist/`: build with `npx tsdown` first.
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
const inFolder = (name) => ({
  [`sync/mappings/${name}/${name}.json`]: `${JSON.stringify(mapping(name), null, 2)}\n`,
});
const sync = (...names) => ({
  sync: { _id: 'sync', mappings: names.map(mapping) },
});

suite('push connector-mappings of all the mappings on a terminal', () => {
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
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-mappings-work-'));
    recordPath = path.join(home, 'requests.jsonl');
  });

  afterEach(() => {
    fakeAm?.stop();
    removeShellTestHome(home);
    fs.rmSync(work, { recursive: true, force: true });
  });

  /** Starts the tenant with these mappings, puts these folders in the working directory and runs the command with these actions. */
  const run = async ({ tenant, folders, args = [] }, actions) => {
    fakeAm = await startFakeAm({
      recordPath,
      journey: 'service-account',
      idmEntities: sync(...tenant),
    });
    for (const [file, text] of Object.entries(
      Object.assign({}, ...folders.map(inFolder))
    )) {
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
        'connector-mappings',
        ...args,
        `http://127.0.0.1:${fakeAm.port}/am`,
        'alpha',
        '--type',
        'cloud',
      ],
      actions,
    });
  };
  const requests = () =>
    readRequests(recordPath).filter(({ url }) => url.includes('/openidm/config/sync'));
  const writes = () =>
    requests()
      .filter(({ method }) => method === 'PUT')
      .map(({ body }) => JSON.parse(body).mappings.map(({ name }) => name));
  const reads = () => requests().filter(({ method }) => method === 'GET');

  const QUESTION = 'Continue?';

  test(
    'the plan is shown before the question, and n sends nothing and exits 1',
    async () => {
      const result = await run(
        {
          tenant: ['zionToMatrix', 'matrixToOracle', 'oracleToZion'],
          folders: ['zionToMatrix'],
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
      expect(reads()).toHaveLength(1);
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'y sends the one replacement, with the mappings of the folder only',
    async () => {
      const result = await run(
        {
          tenant: ['zionToMatrix', 'matrixToOracle', 'oracleToZion'],
          folders: ['zionToMatrix'],
        },
        answer('y')
      );
      expect(result.exitCode).toBe(0);
      expect(writes()).toEqual([['zionToMatrix']]);
    },
    TIMEOUT
  );

  test(
    'a folder that holds every mapping of the tenant, and one more, asks nothing',
    async () => {
      const result = await run(
        {
          tenant: ['zionToMatrix'],
          folders: ['zionToMatrix', 'matrixToOracle'],
        },
        finish
      );
      expect(result.exitCode).toBe(0);
      expect(result.plainOutput).not.toContain(QUESTION);
      // the mappings go in the order of the folder names
      expect(writes()).toEqual([['matrixToOracle', 'zionToMatrix']]);
    },
    TIMEOUT
  );

  test(
    '--dry-run shows what would be replaced, added and deleted, asks nothing and sends nothing',
    async () => {
      const result = await run(
        {
          tenant: ['matrixToOracle', 'oracleToZion'],
          folders: ['zionToMatrix', 'matrixToOracle'],
          args: ['--dry-run'],
        },
        finish
      );
      expect(result.exitCode).toBe(0);
      for (const line of [
        'replaced (in both): matrixToOracle',
        'added (only in the folder): zionToMatrix',
        'deleted (only on the tenant): oracleToZion',
        'Dry run: nothing was replaced and nothing was pushed.',
      ]) {
        expect(result.plainOutput).toContain(line);
      }
      expect(result.plainOutput).not.toContain(QUESTION);
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'a mapping that is named asks nothing, deletes nothing and reads the configuration once, for its own write',
    async () => {
      const result = await run(
        {
          tenant: ['matrixToOracle', 'oracleToZion'],
          folders: ['zionToMatrix'],
          args: ['-i', 'zionToMatrix'],
        },
        finish
      );
      expect(result.exitCode).toBe(0);
      expect(result.plainOutput).not.toContain(QUESTION);
      expect(writes()).toEqual([
        ['matrixToOracle', 'oracleToZion', 'zionToMatrix'],
      ]);
    },
    TIMEOUT
  );
});
