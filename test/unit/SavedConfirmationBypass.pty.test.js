import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { readRequests } from '../utils/FakeAmLog.js';
import { answerReady } from '../utils/ReadyStep.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * A saved `-y, --yes` or `--force` never answers a confirmation (frodo-cli#1668).
 * Before, `<command> --prompt --save-defaults` wrote `yes` to
 * ~/.frodo/Defaults.json and every later run of that command on a terminal
 * applied it as if it had been typed: `config push connector-mappings` and
 * `saml cot delete -a` printed no plan, asked nothing and deleted. Now a store
 * file that already holds one (a person saved it with an older version) is not
 * applied, and the editor still lets a person pick `-y` for THIS run but does
 * not write it. The commands ask as the records say
 * (https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md,
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0047-the-interactive-prompting-framework-never-changes-a-complete-command-line-and-is-invisible-when-it-is-off.md):
 * the plan, then the question, and no write before the answer. The request log
 * of the fake tenant is the proof of what was sent. The commands run `dist/`:
 * build with `npx tsdown` first. The rule for every command of the tree is in
 * ConfirmationBypassDefaults.test.js; the store in DefaultsStore.test.ts.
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
/** The editor: filter to the `yes` option, select it, commit the set, and stop at the Ready step. */
const pickYes = [
  waitFor('Optional options for'),
  { type: 'sleep', ms: 400 },
  { type: 'send', text: 'yes' },
  { type: 'sleep', ms: 600 },
  { type: 'key', name: 'space' },
  { type: 'sleep', ms: 400 },
  { type: 'key', name: 'enter' },
];
/**
 * The editor: filter to `yes`, select it, change the filter to `other` and select that too, commit the
 * set, and stop at the Ready step. The filter is cleared with backspace between the two.
 */
const pickYesAnd = (other) => [
  waitFor('Optional options for'),
  { type: 'sleep', ms: 400 },
  { type: 'send', text: 'yes' },
  { type: 'sleep', ms: 600 },
  { type: 'key', name: 'space' },
  { type: 'sleep', ms: 400 },
  ...[1, 2, 3].map(() => ({ type: 'key', name: 'backspace' })),
  { type: 'sleep', ms: 400 },
  { type: 'send', text: other },
  { type: 'sleep', ms: 600 },
  { type: 'key', name: 'space' },
  { type: 'sleep', ms: 400 },
  { type: 'key', name: 'enter' },
];
/** What the editor prints for what it did not keep, to the end of its line: nothing may follow the names. */
const notSavedLine = (flags) =>
  new RegExp(
    `Not saved as a default, used for this run only: ${flags.replace(/[-,.]/g, '\\$&')}\\.\\s*$`,
    'm'
  );
/** Cancel at the Ready step: the command does not run. */
const cancelAtReady = [
  waitFor('Ready to run\\?'),
  { type: 'sleep', ms: 500 },
  { type: 'key', name: 'escape' },
  ...finish,
];

const MAPPINGS_STORE_KEY = 'frodo config push connector-mappings';
const COT_STORE_KEY = 'frodo saml cot delete';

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

const circle = (_id, trustedProviders) => ({
  _id,
  status: 'active',
  trustedProviders,
});
const MATRIX = circle('matrix-circle', ['matrix-idp|saml2', 'zion-sp|saml2']);
const ZION = circle('zion-circle', ['zion-sp|saml2']);
const EMPTY = circle('empty-circle', []);
const PROVIDERS = [
  {
    location: 'hosted',
    entityId: 'matrix-idp',
    config: { identityProvider: {} },
  },
  { location: 'remote', entityId: 'zion-sp', config: { serviceProvider: {} } },
];

suite('a saved confirmation bypass on a terminal', () => {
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
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'frodo-bypass-work-'));
    recordPath = path.join(home, 'requests.jsonl');
  });

  afterEach(() => {
    fakeAm?.stop();
    removeShellTestHome(home);
    fs.rmSync(work, { recursive: true, force: true });
  });

  const defaultsFile = () => path.join(home, '.frodo', 'Defaults.json');
  /** What an older version saved, or a person typed into the file. */
  const poison = (entries) => {
    fs.mkdirSync(path.dirname(defaultsFile()), { recursive: true });
    fs.writeFileSync(defaultsFile(), JSON.stringify(entries));
  };
  const storedDefaults = () =>
    fs.existsSync(defaultsFile())
      ? JSON.parse(fs.readFileSync(defaultsFile(), 'utf8'))
      : undefined;

  const runCommand = (words, args, actions) =>
    runShellScenario({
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
        ...words,
        ...args,
        `http://127.0.0.1:${fakeAm.port}/am`,
        'alpha',
        '--type',
        'cloud',
      ],
      actions,
    });

  // `config push connector-mappings`: the tenant holds three mappings, the folder one, so the push deletes two
  const pushMappings = async (args, actions) => {
    fakeAm = await startFakeAm({
      recordPath,
      journey: 'service-account',
      idmEntities: sync('zionToMatrix', 'matrixToOracle', 'oracleToZion'),
    });
    for (const [file, text] of Object.entries(inFolder('zionToMatrix'))) {
      fs.mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
      fs.writeFileSync(path.join(work, file), text);
    }
    return runCommand(['config', 'push', 'connector-mappings'], args, actions);
  };
  const mappingWrites = () =>
    readRequests(recordPath)
      .filter(
        ({ method, url }) =>
          url.includes('/openidm/config/sync') && method === 'PUT'
      )
      .map(({ body }) => JSON.parse(body).mappings.map(({ name }) => name));

  // `saml cot delete`: three circles, one lists no provider
  const cot = async (args, actions) => {
    fakeAm = await startFakeAm({
      recordPath,
      journey: 'service-account',
      circlesOfTrust: {
        alpha: [MATRIX, ZION, EMPTY].map((one) => ({ ...one })),
      },
      samlProviders: PROVIDERS,
    });
    return runCommand(['saml', 'cot', 'delete'], args, actions);
  };
  const cotWrites = () =>
    readRequests(recordPath)
      .filter(({ method }) => ['DELETE', 'PUT', 'PATCH'].includes(method))
      .map(({ method, url }) => `${method} ${url}`);

  const QUESTION = 'Continue?';
  const MAPPINGS_PLAN = [
    'replaced (in both): zionToMatrix',
    'added (only in the folder): none',
    'deleted (only on the tenant): matrixToOracle, oracleToZion',
  ];

  describe('config push connector-mappings', () => {
    test.each([
      ['a clean home', undefined],
      ['a store file that holds yes', { [MAPPINGS_STORE_KEY]: { yes: true } }],
    ])(
      'with %s: the plan, then the question; n sends nothing and exits 1',
      async (_name, entries) => {
        if (entries) poison(entries);
        const result = await pushMappings([], answer('n'));
        const plain = result.plainOutput;
        expect(result.exitCode).toBe(1);
        for (const line of MAPPINGS_PLAN) {
          expect(plain).toContain(line);
          expect(plain.indexOf(line)).toBeLessThan(plain.indexOf(QUESTION));
        }
        expect(plain).toContain('Delete aborted.');
        expect(plain).toContain('Nothing was sent.');
        expect(mappingWrites()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'with a store file that holds yes: y sends the one replacement after the answer',
      async () => {
        poison({ [MAPPINGS_STORE_KEY]: { yes: true } });
        const result = await pushMappings([], answer('y'));
        expect(result.exitCode).toBe(0);
        expect(result.plainOutput).toContain(QUESTION);
        expect(mappingWrites()).toEqual([['zionToMatrix']]);
      },
      TIMEOUT
    );

    test(
      'with a store file that holds yes and another default: the other default is still applied',
      async () => {
        // --dry-run is a switch that shows the plan and sends nothing: it is saved and applied as before
        poison({ [MAPPINGS_STORE_KEY]: { yes: true, dryRun: true } });
        const result = await pushMappings([], finish);
        expect(result.exitCode).toBe(0);
        expect(result.plainOutput).not.toContain(QUESTION);
        expect(mappingWrites()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'the editor lets -y be picked for this run, says that it is not kept, and writes no file',
      async () => {
        const result = await pushMappings(
          ['--prompt', '--save-defaults'],
          [...pickYes, ...cancelAtReady]
        );
        expect(result.plainOutput).toMatch(notSavedLine('-y, --yes'));
        expect(result.plainOutput).not.toContain('as defaults for');
        expect(result.plainOutput).not.toMatch(/Saved \d+ option/);
        expect(storedDefaults()).toBeUndefined();
        expect(mappingWrites()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'the editor with -y and another option saves the other one only, and the message names -y alone',
      async () => {
        const result = await pushMappings(
          ['--prompt', '--save-defaults'],
          [...pickYesAnd('force-up'), ...cancelAtReady]
        );
        const plain = result.plainOutput;
        expect(plain).toMatch(
          /Saved 1 option as defaults for 'frodo config push connector-mappings'\.\s*$/m
        );
        expect(plain).toMatch(notSavedLine('-y, --yes'));
        expect(storedDefaults()).toEqual({
          [MAPPINGS_STORE_KEY]: { forceUpdate: true },
        });
        expect(mappingWrites()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'the -y that was picked in the editor holds for that run: it asks nothing and replaces, and still no file is written',
      async () => {
        const result = await pushMappings(
          ['--prompt', '--save-defaults'],
          [...pickYes, ...answerReady({ clear: true }), ...finish]
        );
        expect(result.exitCode).toBe(0);
        expect(result.plainOutput).not.toContain(QUESTION);
        expect(mappingWrites()).toEqual([['zionToMatrix']]);
        expect(storedDefaults()).toBeUndefined();
      },
      TIMEOUT
    );

    test(
      'a later run after the editor asks again (nothing was kept)',
      async () => {
        await pushMappings(
          ['--prompt', '--save-defaults'],
          [...pickYes, ...cancelAtReady]
        );
        fakeAm.stop();
        const result = await pushMappings([], answer('n'));
        expect(result.exitCode).toBe(1);
        expect(result.plainOutput).toContain(QUESTION);
        expect(mappingWrites()).toEqual([]);
      },
      TIMEOUT
    );
  });

  describe('saml cot delete', () => {
    const PLAN_LINE = 'Dry run: Deleting circle of trust: empty-circle';

    test.each([
      ['a clean home', undefined],
      ['a store file that holds yes', { [COT_STORE_KEY]: { yes: true } }],
    ])(
      '-a with %s: the plan, then the question; n deletes nothing and exits 1',
      async (_name, entries) => {
        if (entries) poison(entries);
        const result = await cot(['-a'], answer('n'));
        const plain = result.plainOutput;
        expect(result.exitCode).toBe(1);
        expect(plain).toContain('Plan (nothing is deleted yet):');
        expect(plain).toContain(PLAN_LINE);
        expect(plain.indexOf(PLAN_LINE)).toBeLessThan(plain.indexOf(QUESTION));
        expect(plain).toContain('Delete aborted.');
        expect(cotWrites()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      '-a with a store file that holds yes: y deletes the circle that lists no provider, after the answer',
      async () => {
        poison({ [COT_STORE_KEY]: { yes: true } });
        const result = await cot(['-a'], answer('y'));
        expect(result.exitCode).toBe(1);
        expect(result.plainOutput).toContain(QUESTION);
        expect(cotWrites()).toEqual([
          'DELETE /am/json/realms/root/realms/alpha/realm-config/federation/circlesoftrust/empty-circle',
        ]);
      },
      TIMEOUT
    );

    test(
      '-i of a circle that lists providers with a store file that holds force: still refused, asks nothing, deletes nothing',
      async () => {
        // a saved --force would turn the refusal into a (asked) delete of a circle that other objects rely on
        poison({ [COT_STORE_KEY]: { force: true } });
        const result = await cot(['-i', 'matrix-circle'], finish);
        expect(result.exitCode).toBe(1);
        expect(result.plainOutput).toContain(
          "Circle of trust 'matrix-circle' lists providers (matrix-idp, zion-sp), so it is not deleted."
        );
        expect(result.plainOutput).not.toContain(QUESTION);
        expect(cotWrites()).toEqual([]);
      },
      TIMEOUT
    );

    test(
      'the editor lets -y be picked for this run and writes nothing',
      async () => {
        const result = await cot(
          ['-a', '--prompt', '--save-defaults'],
          [...pickYes, ...cancelAtReady]
        );
        expect(result.plainOutput).toMatch(notSavedLine('-y, --yes'));
        expect(storedDefaults()).toBeUndefined();
        expect(cotWrites()).toEqual([]);
      },
      TIMEOUT
    );
  });

  // `config promote run` and `dry-run` ask, when the platform stops for encrypted secrets, whether to go on without them. `-y`
  // does not answer that question; `-I, --ignore-encrypted-secrets` does, so a saved one must not (the fake tenant serves the
  // promotion API)
  describe('config promote', () => {
    const LOCK_ID = 'lock-of-the-bypass-test';
    const API = '/environment/promotion/';
    const COMPLETED = { status: 'READY', message: 'Promotion completed' };
    const ENCRYPTED = {
      status: 'ERROR',
      message: 'Found encrypted values in the AM/IDM configuration',
      encryptedSecrets: ['* am/services/realm/root-alpha/x.json:9'],
    };
    const ENCRYPTED_QUESTION = {
      type: 'wait_plain',
      regex: 'ignore the encrypted secrets\\? Continue\\? \\(y/N\\)',
      timeoutMs: 60000,
    };
    const ENDED = { type: 'wait_exit', timeoutMs: 60000 };

    const promote = async (
      verb,
      args,
      actions,
      script = [{ statuses: [ENCRYPTED] }, { statuses: [COMPLETED] }]
    ) => {
      fakeAm = await startFakeAm({
        journey: 'service-account',
        recordPath,
        promotion: {
          lockId: LOCK_ID,
          promote: script,
        },
      });
      return runShellScenario({
        homeDir: home,
        allowPrompting: true,
        env: { FRODO_SA_ID: 'test-account', FRODO_SA_JWK: jwk },
        args: [
          'config',
          'promote',
          verb,
          ...args,
          `http://127.0.0.1:${fakeAm.port}/am`,
          '--type',
          'cloud',
        ],
        actions,
      });
    };
    const promoteBodies = () =>
      readRequests(recordPath)
        .filter(
          ({ method, url }) =>
            method === 'POST' && url.endsWith(`${API}promote`)
        )
        .map(({ body }) => JSON.parse(body).ignoreEncryptedSecrets);
    const unlocked = () =>
      readRequests(recordPath).some(
        ({ method, url }) =>
          method === 'DELETE' && url.endsWith(`${API}lock/${LOCK_ID}`)
      );

    test.each([
      ['run', 'a clean home', undefined],
      [
        'run',
        'a store file that holds ignoreEncryptedSecrets',
        { 'frodo config promote run': { ignoreEncryptedSecrets: true } },
      ],
      [
        'dry-run',
        'a store file that holds ignoreEncryptedSecrets',
        {
          'frodo config promote dry-run': { ignoreEncryptedSecrets: true },
        },
      ],
    ])(
      '%s with %s: the question about the encrypted secrets is asked, and n runs nothing again, unlocks and exits 1',
      async (verb, _name, entries) => {
        if (entries) poison(entries);
        const result = await promote(
          verb,
          ['--full', '-y'],
          [ENCRYPTED_QUESTION, { type: 'send_line', text: 'n' }, ENDED]
        );
        expect(result.plainOutput).toContain(
          '* am/services/realm/root-alpha/x.json:9'
        );
        // one start, sent with the encrypted secrets not ignored
        expect(promoteBodies()).toEqual([false]);
        expect(unlocked()).toBe(true);
        expect(result.exitCode).toBe(1);
      },
      TIMEOUT * 2
    );

    test(
      'run with a store file that holds ignoreEncryptedSecrets: y to the question runs it again with them ignored, after the answer',
      async () => {
        poison({
          'frodo config promote run': { ignoreEncryptedSecrets: true },
        });
        const result = await promote(
          'run',
          ['--full', '-y'],
          [ENCRYPTED_QUESTION, { type: 'send_line', text: 'y' }, ENDED]
        );
        expect(promoteBodies()).toEqual([false, true]);
        expect(result.exitCode).toBe(0);
      },
      TIMEOUT * 2
    );

    test(
      'run with -I on the command line still answers it in advance: one start, no question',
      async () => {
        const result = await promote(
          'run',
          ['--full', '-y', '-I'],
          [ENDED],
          [{ statuses: [COMPLETED] }]
        );
        expect(promoteBodies()).toEqual([true]);
        expect(result.plainOutput).not.toContain(
          'ignore the encrypted secrets'
        );
        expect(unlocked()).toBe(true);
        expect(result.exitCode).toBe(0);
      },
      TIMEOUT * 2
    );
  });
});
