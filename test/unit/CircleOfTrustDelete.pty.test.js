import cp from 'child_process';
import { generateKeyPairSync } from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import { ensureFrodoArtifact } from '../e2e/utils/FrodoBinary.cjs';
import { extractExamples, tokenize } from '../utils/CommandExamples.js';
import { readRequests } from '../utils/FakeAmLog.js';
import { answerReady } from '../utils/ReadyStep.js';
import {
  createShellTestHome,
  removeShellTestHome,
  runShellScenario,
} from '../utils/ShellPty.js';
import { startFakeAm } from '../utils/StartFakeAm.js';

/**
 * `frodo saml cot delete` on a real terminal against a fake tenant (a command
 * that can delete more than the one object it names asks first:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0037-a-command-that-can-delete-more-than-the-one-object-it-names-asks-first.md;
 * an entity named by -i gets its picker from the framework:
 * https://github.com/rockcarver/frodo-cli/blob/main/docs/decisions/0038-an-entity-named-by-i-or-n-gets-its-picker-from-the-framework.md).
 * The plan of a delete of all of them, with the providers each circle lists,
 * appears BEFORE the question; a "no" deletes nothing and exits 1; a "yes"
 * deletes exactly the circles of the realm; the picker of -i offers the circles
 * and the one chosen is deleted by its id. The request log of the fake tenant is
 * the proof of what was deleted. The commands run `dist/`: build with `npx
 * tsdown` first.
 */
const hasPty =
  process.platform !== 'win32' &&
  cp.spawnSync('python3', ['-c', 'import pty']).status === 0;
const suite = hasPty ? describe : describe.skip;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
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
/** The last frame a capture holds. */
const lastFrame = (plain) => plain.split('┌ Navigate').pop();
/** The command as the footer of a frame shows it. */
const footer = (frame) => frame.split('└').pop();

const circle = (_id, trustedProviders) => ({
  _id,
  status: 'active',
  trustedProviders,
});
const EMPTY = circle('empty-circle', []);
const MATRIX = circle('matrix-circle', ['matrix-idp|saml2', 'zion-sp|saml2']);
const ZION = circle('zion-circle', ['zion-sp|saml2']);
const CIRCLES = [MATRIX, ZION, EMPTY];
const url = (one) =>
  `DELETE /am/json/realms/root/realms/alpha/realm-config/federation/circlesoftrust/${one._id}`;

suite('saml cot delete on a terminal', () => {
  let home;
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

  beforeEach(async () => {
    home = createShellTestHome();
    recordPath = path.join(home, 'requests.jsonl');
    fakeAm = await startFakeAm({
      recordPath,
      journey: 'service-account',
      circlesOfTrust: { alpha: CIRCLES.map((one) => ({ ...one })) },
    });
  });

  afterEach(() => {
    fakeAm?.stop();
    removeShellTestHome(home);
  });

  /** Runs the command on a terminal against the fake tenant with these actions. */
  const run = (args, actions) =>
    runShellScenario({
      homeDir: home,
      allowPrompting: true,
      env: {
        ...noCredentials,
        FRODO_CONNECTION_PROFILES_PATH: path.join(home, 'Connections.json'),
        FRODO_SA_ID: 'test-account',
        FRODO_SA_JWK: jwk,
      },
      args: [
        'saml',
        'cot',
        'delete',
        ...args,
        `http://127.0.0.1:${fakeAm.port}/am`,
        'alpha',
        '--type',
        'cloud',
      ],
      actions,
    });
  const writes = () =>
    readRequests(recordPath)
      .filter((request) => ['DELETE', 'PUT', 'PATCH'].includes(request.method))
      .map((request) => `${request.method} ${request.url}`);

  /** The plan lines that the question of a delete of all of them follows. */
  const PLAN = [
    'Plan (nothing is deleted yet):',
    'Dry run: Deleting circle of trust: empty-circle',
    'Dry run: Deleting circle of trust: matrix-circle (trusted providers: matrix-idp, zion-sp)',
    'Dry run: Deleting circle of trust: zion-circle (trusted providers: zion-sp)',
    'Deleting a circle of trust does not delete the providers it lists. Without the circle there is no federation between them through it.',
  ];
  const QUESTION = 'Delete all circles of trust?';

  test(
    '-a: the plan with the providers each circle lists is shown, then the question; n deletes nothing and exits 1',
    () => {
      const result = run(['-a'], answer('n'));
      const plain = result.plainOutput;
      expect(result.exitCode).toBe(1);
      for (const line of PLAN) {
        expect(plain).toContain(line);
        expect(plain.indexOf(line)).toBeLessThan(plain.indexOf(QUESTION));
      }
      // the heading comes first, so that the lines of a dry run read as a plan
      expect(plain.indexOf(PLAN[0])).toBeLessThan(plain.indexOf(PLAN[1]));
      // the question names the host and the realm: a circle belongs to a realm
      expect(plain).toContain(
        `This permanently deletes all circles of trust from http://127.0.0.1:${fakeAm.port}/am (realm alpha).`
      );
      expect(plain).toContain('Delete aborted.');
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    '-a: y deletes exactly the circles of the realm, and no provider',
    () => {
      const result = run(['-a'], answer('y'));
      expect(result.exitCode).toBe(0);
      expect([...writes()].sort()).toEqual(CIRCLES.map(url).sort());
      expect(result.plainOutput).toContain(
        'Deleting circle of trust: matrix-circle (trusted providers: matrix-idp, zion-sp)'
      );
    },
    TIMEOUT
  );

  test(
    '-a -d: the plan is the whole output, no question, no write',
    () => {
      const result = run(['-a', '-d'], finish);
      expect(result.exitCode).toBe(0);
      for (const line of PLAN.slice(1)) {
        expect(result.plainOutput).toContain(line);
      }
      expect(result.plainOutput).not.toContain('Continue?');
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  /** The pick: choose `-i` in the menu, choose a circle of the list, and run. */
  const pick = (down = 0) => [
    waitFor('Choose what to delete'),
    settle,
    { type: 'key', name: 'down' },
    { type: 'key', name: 'enter' },
    waitFor('Select circle of trust to act on'),
    settle,
    { type: 'capture', label: 'picker' },
    ...Array.from({ length: down }, () => ({ type: 'key', name: 'down' })),
    { type: 'key', name: 'enter' },
    waitFor('Ready to run\\?'),
    settle,
    { type: 'capture', label: 'ready' },
    ...answerReady(),
    ...finish,
  ];

  test(
    'the pick of -i offers the circles by id, and the one chosen is deleted by its id',
    () => {
      // the rows are sorted by id: empty-circle, matrix-circle, zion-circle
      const result = run([], pick(1));
      const picker = lastFrame(result.captures.picker.plain);
      for (const one of CIRCLES) expect(picker).toContain(one._id);
      expect(footer(lastFrame(result.captures.ready.plain))).toContain(
        '--cot-id matrix-circle'
      );
      expect(result.exitCode).toBe(0);
      expect(writes()).toEqual([url(MATRIX)]);
    },
    TIMEOUT
  );

  test(
    'with -d the pick shows the circle and its providers and deletes nothing',
    () => {
      const result = run(['-d'], pick(2));
      expect(result.plainOutput).toContain(
        'Dry run: Deleting circle of trust: zion-circle (trusted providers: zion-sp)'
      );
      expect(result.exitCode).toBe(0);
      expect(writes()).toEqual([]);
    },
    TIMEOUT
  );

  test(
    'the usage examples that name a connection run as written on a terminal, open no prompt and succeed',
    async () => {
      const help = cp.spawnSync(
        process.execPath,
        [path.join(ROOT, 'dist/launch.cjs'), 'saml', 'cot', 'delete', '-hhh'],
        { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } }
      );
      // the example with a full login (host, realm, user and password) names no connection profile
      const examples = extractExamples(help.stdout).filter((line) =>
        line.endsWith(' matrix')
      );
      expect(examples).toHaveLength(4);
      for (const example of examples) {
        // a circle of the sample id, so that every example finds what it names
        fakeAm.stop();
        fakeAm = await startFakeAm({
          recordPath,
          journey: 'service-account',
          circlesOfTrust: {
            alpha: [circle('zion-circle-of-trust', ['zion-sp|saml2'])],
          },
        });
        // `frodo saml cot delete <options> matrix`: the connection profile is the fake tenant here
        const options = tokenize(example).slice(4, -1);
        const result = run(options, finish);
        expect({ example, exitCode: result.exitCode }).toEqual({
          example,
          exitCode: 0,
        });
        for (const prompt of [
          'Choose what to delete',
          'Select circle of trust',
          'Continue?',
          'Ready to run?',
        ]) {
          expect({ example, prompt: result.plainOutput.includes(prompt) }).toEqual({
            example,
            prompt: false,
          });
        }
      }
    },
    TIMEOUT * 2
  );
});
