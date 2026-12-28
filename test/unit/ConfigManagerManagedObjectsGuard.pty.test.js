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
 * The question of the pushes that replace the configuration `managed` of IDM, on a real terminal against a fake tenant
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md,
 * a command that can delete more than the one object it names asks first):
 * - the types that would be replaced, added and deleted are shown BEFORE the question, and the question names the ones that
 *   would be deleted;
 * - a "no" sends nothing and exits 1, a "yes" sends the replacement;
 * - with FRODO_NO_PROMPT a terminal is not asked: the push is refused;
 * - `push all-static` asks once for each of its two steps before it writes anything, so a "no" to the second sends nothing;
 * - an import asks the same question, and `idm schema object import` asks it before its question about the schema.
 * The cases without a terminal are ConfigManagerManagedObjectsGuardFakeTenant.test.js. The request log of the fake tenant is
 * the proof of what was sent. The commands run `dist/`: build with `npx tsdown` first.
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
/**
 * Waits for the question that holds these words (a text of the terminal holds all that came before) and answers it. The end of
 * the question is waited for, not `Continue?`: the width of the terminal breaks a long question anywhere.
 */
const answerTo = (words, letter) => [
  waitFor(`${words}[\\s\\S]*\\(y/N\\)`),
  settle,
  { type: 'send', text: letter },
  { type: 'key', name: 'enter' },
];

const type = (name) => ({
  name,
  schema: { type: 'object', properties: {}, order: [], required: [] },
});
const mapping = (name) => ({
  name,
  source: 'managed/alpha_user',
  target: `system/${name}/account`,
});

suite(
  'a push that replaces the managed configuration asks on a terminal',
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
      work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-mo-pty-work-'));
      recordPath = path.join(home, 'requests.jsonl');
    });

    afterEach(() => {
      fakeAm?.stop();
      removeShellTestHome(home);
      fs.rmSync(work, { recursive: true, force: true });
    });

    const put = (file, content) => {
      const target = path.join(work, file);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, JSON.stringify(content));
    };

    /** Starts the tenant, and runs `frodo <command> ...` (default `config push`) with these actions. */
    const run = async (args, actions, env = {}, command = ['config', 'push']) => {
      fakeAm = await startFakeAm({
        recordPath,
        journey: 'service-account',
        acceptWrites: true,
        emptyCollections: true,
        idmEntities: {
          managed: {
            _id: 'managed',
            objects: ['alpha_user', 'alpha_role'].map(type),
          },
          sync: { _id: 'sync', mappings: ['zion', 'matrix'].map(mapping) },
        },
      });
      return runShellScenario({
        homeDir: home,
        allowPrompting: true,
        cwd: work,
        env: {
          ...noCredentials,
          FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
          FRODO_SA_ID: 'test-account',
          FRODO_SA_JWK: jwk,
          ...env,
        },
        args: [
          ...command,
          ...args,
          '-D',
          work,
          `http://127.0.0.1:${fakeAm.port}/am`,
          'alpha',
          '-m',
          'cloud',
        ],
        actions,
      });
    };
    const writes = () =>
      readRequests(recordPath)
        .filter(
          ({ method, url }) => method === 'PUT' && url.includes('/openidm/')
        )
        .map(({ url }) => url.split('?')[0].split('/openidm/')[1]);

    const oneType = () =>
      put('managed-objects/alpha_user/alpha_user.json', type('alpha_user'));
    const WHAT = '1 managed object type that the tenant holds';

    test(
      'push managed-objects shows the plan before the question, and n sends nothing and exits 1',
      async () => {
        oneType();

        const result = await run(
          ['managed-objects'],
          [...answerTo(WHAT, 'n'), ...finish]
        );

        const plain = result.plainOutput;
        expect(result.exitCode).toBe(1);
        for (const line of [
          'replaced (in both): alpha_user',
          'added (only in the folder): none',
          'deleted (only on the tenant): alpha_role',
        ]) {
          expect(plain).toContain(line);
          expect(plain.indexOf(line)).toBeLessThan(plain.indexOf('(y/N)'));
        }
        // the managed configuration belongs to no realm: the warning names the host alone, not the realm of the command line
        expect(plain).toContain('This permanently deletes');
        expect(plain).not.toContain('(realm');
        expect(plain).toContain('Delete aborted.');
        expect(plain).toContain('Nothing was sent.');
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'y sends the replacement',
      async () => {
        oneType();

        const result = await run(
          ['managed-objects'],
          [...answerTo(WHAT, 'y'), ...finish]
        );

        expect(result.exitCode).toBe(0);
        expect(writes()).toEqual(['config/managed']);
      },
      TIMEOUT
    );

    test(
      'with FRODO_NO_PROMPT a terminal is not asked: the push is refused and sends nothing',
      async () => {
        oneType();

        const result = await run(['managed-objects'], finish, {
          FRODO_NO_PROMPT: '1',
        });

        expect(result.exitCode).toBe(1);
        expect(result.plainOutput).toContain('there is no interactive terminal');
        expect(result.plainOutput).not.toContain('(y/N)');
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'push all-static asks about the mappings and then about the types before it writes, and a no to the second sends nothing',
      async () => {
        oneType();
        put('sync/mappings/zion/zion.json', mapping('zion'));

        const result = await run(
          ['all-static'],
          [
            ...answerTo('1 connector mapping that the tenant holds', 'y'),
            ...answerTo(WHAT, 'n'),
            ...finish,
          ]
        );

        expect(result.exitCode).toBe(1);
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    const exported = (schema) => ({
      idm: {
        managed: {
          _id: 'managed',
          objects: [{ name: 'alpha_user', ...(schema ? { schema } : {}) }],
        },
      },
    });

    test(
      'config import asks before it writes anything, and n sends nothing',
      async () => {
        put('everything.json', {
          meta: {},
          global: { idm: exported().idm },
          realm: {},
        });

        const result = await run(
          ['-a', '-f', 'everything.json'],
          [...answerTo(WHAT, 'n'), ...finish],
          {},
          ['config', 'import']
        );

        expect(result.exitCode).toBe(1);
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'idm schema object import asks about the deletions and then about the schema, and a no to the second sends nothing',
      async () => {
        put('managed.idm.json', exported({ properties: {} }));

        const result = await run(
          ['-f', 'managed.idm.json'],
          [
            ...answerTo(WHAT, 'y'),
            ...answerTo('Schema changes affect', 'n'),
            ...finish,
          ],
          {},
          ['idm', 'schema', 'object', 'import']
        );

        expect(result.exitCode).toBe(1);
        expect(result.plainOutput).toContain('Import aborted.');
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'push raw asks about the file of openidm/config/managed before it writes any file',
      async () => {
        put('raw/openidm/config/audit.json', { _id: 'audit' });
        put('raw/openidm/config/managed.json', {
          _id: 'managed',
          objects: [type('alpha_user')],
        });

        const result = await run(
          ['raw'],
          [...answerTo(WHAT, 'n'), ...finish]
        );

        expect(result.exitCode).toBe(1);
        expect(writes()).toEqual([]);
      },
      TIMEOUT
    );
  }
);
